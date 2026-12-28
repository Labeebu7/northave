import os
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "NORTHAVE-commerce-v1.1.0.zip")

SKIP_DIRS = {"node_modules", "data", ".git", ".vercel", "dist", "uploads", ".freebuff", "__pycache__", ".cache"}
SKIP_FILES = {".env", ".env.local", ".env.vercel"}
SKIP_SUFFIX = (".zip", ".log", ".db", ".db-wal", ".db-shm")

count = 0
total = 0
with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for base, dirs, files in os.walk(ROOT):
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
        for name in files:
            full = os.path.join(base, name)
            rel = os.path.relpath(full, ROOT).replace("\\", "/")
            if name in SKIP_FILES or name.startswith(".env.") and name != ".env.example":
                continue
            if name.endswith(SKIP_SUFFIX):
                continue
            z.write(full, rel)
            count += 1
            total += os.path.getsize(full)

print(f"created {os.path.basename(OUT)}: {count} files, {os.path.getsize(OUT)} bytes (raw {total})")
