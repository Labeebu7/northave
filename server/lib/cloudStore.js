// MongoDB snapshot store for serverless hosting (Vercel).
//
// The shop keeps its own data model in a SQLite database file. Serverless hosts have
// no permanent disk, so the database file is stored in MongoDB:
//   - collection `store_meta` (one document) holds the snapshot version and a short write lease
//   - GridFS bucket `northave_snapshots` holds compressed database snapshots (last few kept)
//
// Every API request takes the lease, works on the latest snapshot, and writes a new
// snapshot back before the response is sent. One writer at a time keeps the data
// consistent without changing the application code. Reads and writes are serialised,
// which suits a small store; busy requests get a fast "try again" answer.
import fs from 'node:fs';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { config } from '../config.js';
import { reopenDb, closeDb, changeCounter, checkpointForSnapshot } from '../db.js';

const META_COLLECTION = 'store_meta';
const META_ID = 'primary';
const BUCKET_NAME = 'northave_snapshots';
const LEASE_MS = 12000;
const LEASE_WAIT_MS = 5000;
const HISTORY_KEEP = 5;
const ownerId = crypto.randomUUID();

let clientPromise = null;
let meta = null;
let bucket = null;
let localVersion = null;
let baselineChanges = 0;
let driver = null;

// Test seam: lets tests inject a stand-in for the MongoDB driver (see tests/fake-mongo.js).
export function _setCloudDriverForTests(value) {
  driver = value;
  clientPromise = null;
  meta = null;
  bucket = null;
  localVersion = null;
  baselineChanges = 0;
}

export function cloudEnabled() {
  return Boolean(config.mongoUri);
}

async function getDriver() {
  if (driver) return driver;
  driver = await import('mongodb');
  return driver;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function ensureConnected() {
  if (meta) return;
  if (!clientPromise) {
    clientPromise = (async () => {
      const { MongoClient } = await getDriver();
      const client = new MongoClient(config.mongoUri, {
        serverSelectionTimeoutMS: 6000,
        connectTimeoutMS: 6000,
        maxPoolSize: 5,
      });
      await client.connect();
      return client;
    })().catch((err) => {
      clientPromise = null;
      throw err;
    });
  }
  const connected = await clientPromise;
  const database = connected.db(config.mongoDb);
  const metaCollection = database.collection(META_COLLECTION);
  await metaCollection.updateOne(
    { _id: META_ID },
    { $setOnInsert: { version: 0, fileId: null, leaseOwner: null, leaseExpiresAt: null, createdAt: new Date() } },
    { upsert: true },
  );
  const { GridFSBucket } = await getDriver();
  bucket = new GridFSBucket(database, { bucketName: BUCKET_NAME });
  meta = metaCollection;
}

async function acquireLease() {
  const deadline = Date.now() + LEASE_WAIT_MS;
  for (;;) {
    const now = new Date();
    const doc = await meta.findOneAndUpdate(
      { _id: META_ID, $or: [{ leaseOwner: null }, { leaseExpiresAt: { $lt: now } }] },
      { $set: { leaseOwner: ownerId, leaseExpiresAt: new Date(now.getTime() + LEASE_MS) } },
      { returnDocument: 'after' },
    );
    if (doc) return doc;
    if (Date.now() >= deadline) return null;
    await sleep(80 + Math.floor(Math.random() * 80));
  }
}

async function releaseLease() {
  if (!meta) return;
  try {
    await meta.updateOne({ _id: META_ID, leaseOwner: ownerId }, { $set: { leaseOwner: null, leaseExpiresAt: null } });
  } catch {
    /* the lease expires on its own */
  }
}

async function loadSnapshot(metaDoc) {
  if (metaDoc.version === localVersion) return;
  if (!metaDoc.fileId) {
    // Brand-new deployment: start from the empty database created at startup (schema only).
    localVersion = 0;
    reopenDb();
    baselineChanges = 0;
    return;
  }
  const downloadPath = `${config.dbPath}.download`;
  const { ObjectId } = await getDriver();
  await pipeline(bucket.openDownloadStream(new ObjectId(metaDoc.fileId)), fs.createWriteStream(downloadPath));
  const raw = zlib.gunzipSync(await fs.promises.readFile(downloadPath));
  try {
    fs.unlinkSync(downloadPath);
  } catch {
    /* ignore */
  }
  closeDb();
  for (const suffix of ['-wal', '-shm']) {
    try {
      fs.unlinkSync(`${config.dbPath}${suffix}`);
    } catch {
      /* missing is fine */
    }
  }
  await fs.promises.writeFile(config.dbPath, raw);
  reopenDb();
  localVersion = metaDoc.version;
  baselineChanges = 0;
}

async function pruneHistory() {
  try {
    const files = await bucket.find({ filename: { $regex: /^snapshot-/ } }).sort({ uploadDate: -1 }).toArray();
    for (const file of files.slice(HISTORY_KEEP)) {
      await bucket.delete(file._id);
    }
  } catch {
    /* cleanup is best effort */
  }
}

async function persist(metaDoc) {
  if (changeCounter() === baselineChanges) {
    await releaseLease();
    return;
  }
  checkpointForSnapshot();
  const raw = await fs.promises.readFile(config.dbPath);
  const compressed = zlib.gzipSync(raw, { level: 6 });
  const version = metaDoc.version + 1;
  const upload = bucket.openUploadStream(`snapshot-${version}.db.gz`, {
    metadata: { version, createdAt: new Date(), encoding: 'gzip' },
  });
  await pipeline(Readable.from(compressed), upload);
  const fileId = upload.id;
  const result = await meta.updateOne(
    { _id: META_ID, leaseOwner: ownerId },
    { $set: { version, fileId, leaseOwner: null, leaseExpiresAt: null, updatedAt: new Date() } },
  );
  if (!result.matchedCount) {
    // The lease expired while we worked; do not overwrite newer data.
    try {
      await bucket.delete(fileId);
    } catch {
      /* ignore */
    }
    throw new Error('The store lease was lost before the snapshot was saved.');
  }
  localVersion = version;
  baselineChanges = changeCounter();
  await pruneHistory();
}

let queue = Promise.resolve();

function serialized(task) {
  const run = queue.then(task, task);
  queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/**
 * Run one request against the latest snapshot under a write lease.
 * Resolves to { busy: true } when no lease could be taken, or to
 * { busy: false, commit(), abort() } where commit saves the snapshot and releases
 * the lease, and abort discards local state and releases the lease.
 */
export async function beginRequest(onFresh) {
  await ensureConnected();
  return serialized(async () => {
    const metaDoc = await acquireLease();
    if (!metaDoc) return { busy: true };
    try {
      await loadSnapshot(metaDoc);
      if (metaDoc.version === 0 && !metaDoc.fileId && typeof onFresh === 'function') onFresh();
    } catch (err) {
      localVersion = null;
      await releaseLease();
      throw err;
    }
    return {
      busy: false,
      commit: () => persist(metaDoc),
      abort: async () => {
        localVersion = null;
        await releaseLease();
      },
    };
  });
}
