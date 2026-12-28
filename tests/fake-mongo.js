// Minimal in-memory stand-in for the parts of the MongoDB driver used by
// server/lib/cloudStore.js. It is used only by tests/cloud.test.js.
import { Readable, Writable } from 'node:stream';

class ObjectId {
  constructor(value) {
    this.value = String(value || Math.random().toString(16).slice(2) + Date.now().toString(16));
  }
  toString() {
    return this.value;
  }
  equals(other) {
    return String(this) === String(other);
  }
}

function matches(doc, filter) {
  for (const [key, cond] of Object.entries(filter || {})) {
    const value = doc[key];
    if (key === '$or') {
      if (!cond.some((sub) => matches(doc, sub))) return false;
      continue;
    }
    if (cond instanceof ObjectId) {
      if (String(value) !== String(cond)) return false;
      continue;
    }
    if (cond && typeof cond === 'object' && !(cond instanceof Date)) {
      if ('$lt' in cond && !(value < cond.$lt)) return false;
      if ('$regex' in cond && !new RegExp(cond.$regex).test(String(value))) return false;
      if ('$gt' in cond && !(value > cond.$gt)) return false;
      continue;
    }
    if (value instanceof Date && cond instanceof Date) {
      if (value.getTime() !== cond.getTime()) return false;
      continue;
    }
    if (value !== cond) return false;
  }
  return true;
}

function applyUpdate(doc, update, isInsert) {
  if (update.$set) Object.assign(doc, update.$set);
  if (isInsert && update.$setOnInsert) Object.assign(doc, update.$setOnInsert);
}

export function createFakeMongo() {
  const collections = new Map(); // name -> Map(id -> doc)
  const files = new Map(); // bucketName -> Map(id -> file)
  const driver = {
    ObjectId,
    MongoClient: class {
      constructor(uri, options) {
        this.uri = uri;
        this.options = options;
      }
      async connect() {
        return this;
      }
      db() {
        return {
          collection: (name) => {
            if (!collections.has(name)) collections.set(name, new Map());
            const store = collections.get(name);
            const clone = (d) => (d ? structuredCloneSafe(d) : null);
            return {
              updateOne: async (filter, update, opts = {}) => {
                const existing = [...store.values()].find((d) => matches(d, filter));
                if (existing) {
                  applyUpdate(existing, update, false);
                  return { matchedCount: 1, modifiedCount: 1 };
                }
                if (opts.upsert) {
                  const doc = { ...filter };
                  for (const v of Object.values(doc)) {
                    if (v && typeof v === 'object') delete doc[Object.keys(doc).find((k) => doc[k] === v)];
                  }
                  applyUpdate(doc, update, true);
                  store.set(String(doc._id), doc);
                  return { matchedCount: 0, modifiedCount: 0, upsertedId: doc._id };
                }
                return { matchedCount: 0, modifiedCount: 0 };
              },
              findOneAndUpdate: async (filter, update, opts = {}) => {
                const existing = [...store.values()].find((d) => matches(d, filter));
                if (!existing) return null;
                applyUpdate(existing, update, false);
                return clone(existing);
              },
              find: (filter = {}) => {
                const rows = [...store.values()].filter((d) => matches(d, filter));
                return {
                  sort: () => ({
                    toArray: async () => rows.map(clone),
                  }),
                  toArray: async () => rows.map(clone),
                };
              },
            };
          },
        };
      }
    },
    GridFSBucket: class {
      constructor(db, { bucketName }) {
        if (!files.has(bucketName)) files.set(bucketName, new Map());
        this.store = files.get(bucketName);
      }
      openUploadStream(filename, options = {}) {
        const store = this.store;
        const id = new ObjectId();
        let chunks = [];
        const stream = new Writable({
          write(chunk, _enc, cb) {
            chunks.push(Buffer.from(chunk));
            cb();
          },
          final(cb) {
            store.set(String(id), {
              _id: id,
              filename,
              metadata: options.metadata || {},
              uploadDate: new Date(),
              data: Buffer.concat(chunks),
            });
            cb();
          },
        });
        stream.id = id;
        return stream;
      }
      openDownloadStream(id) {
        const file = this.store.get(String(id));
        if (!file) {
          const stream = new Readable({
            read() {
              this.destroy(new Error('File not found'));
            },
          });
          return stream;
        }
        return Readable.from([file.data]);
      }
      find(filter = {}) {
        const rows = [...this.store.values()]
          .filter((f) => matches(f, filter))
          .map((f) => ({ _id: f._id, filename: f.filename, metadata: f.metadata, uploadDate: f.uploadDate }));
        const sorted = (dir) => {
          const copy = [...rows].sort((a, b) => (dir < 0 ? b.uploadDate - a.uploadDate : a.uploadDate - b.uploadDate));
          return { toArray: async () => copy };
        };
        return {
          sort: (spec) => sorted(spec && spec.uploadDate),
          toArray: async () => rows,
        };
      }
      async delete(id) {
        this.store.delete(String(id));
      }
    },
  };
  return {
    driver,
    collections,
    files,
    meta: () => collections.get('store_meta')?.get('primary') || null,
    snapshotFiles: (bucketName = 'northave_snapshots') => [...(files.get(bucketName)?.values() || [])],
  };
}

function structuredCloneSafe(value) {
  if (value instanceof ObjectId) return new ObjectId(String(value));
  if (value instanceof Date) return new Date(value.getTime());
  if (Array.isArray(value)) return value.map(structuredCloneSafe);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = structuredCloneSafe(v);
    return out;
  }
  return value;
}
