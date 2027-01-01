"""Read only the supplied ZIP descriptor. Entry names never become OS paths."""
import hashlib
import json
import os
import stat
import sys
import zipfile


def require(condition):
    if not condition:
        raise ValueError("invalid archive")


def run():
    options = json.load(sys.stdin)
    with os.fdopen(3, "rb") as source, zipfile.ZipFile(source) as archive:
        rows = archive.infolist()
        require(len(rows) == options["files"])
        total = 0
        index = []
        for item in rows:
            kind = stat.S_IFMT(item.external_attr >> 16)
            require(kind in (0, stat.S_IFREG) and not item.is_dir())
            require(item.filename == item.orig_filename and not item.flag_bits & 1)
            require(item.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED))
            name = item.filename
            if name.startswith("./"):
                name = name[2:]
            total += item.file_size
            index.append([name, item.file_size])
        if options.get("bytes") is not None:
            require(options["bytes"] == total)
        if "index" not in options:
            print(json.dumps(index))
            return
        require(index == options["index"])
        hashes = []
        for number, item in enumerate(rows):
            digest = hashlib.sha256()
            size = 0
            # The caller supplies a new private directory. No archive paths,
            # permissions, links or extended attributes are materialized.
            with archive.open(item) as src, open(str(number), "xb") as dst:
                while True:
                    chunk = src.read(1024 * 1024)
                    if not chunk:
                        break
                    size += len(chunk)
                    require(size <= item.file_size)
                    digest.update(chunk)
                    dst.write(chunk)
                require(size == item.file_size)
            hashes.append(digest.hexdigest())
        print(json.dumps(hashes))


if __name__ == "__main__":
    try:
        run()
    except Exception:
        sys.exit(1)
