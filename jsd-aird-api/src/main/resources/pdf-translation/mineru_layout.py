"""Local, single-input BabelDOC layout RPC for PDFMathTranslate-next 2.10.2."""

import json
import math
import os
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib.metadata import version
from pathlib import Path
from threading import Thread
from time import perf_counter

import msgpack


NAMES = ("title", "plain text", "abandon", "figure", "figure_caption", "table",
         "table_caption", "table_footnote", "isolate_formula", "formula_caption")
MAX_REQUEST = 4 * 1024 * 1024
RPC_ENV = "AIRD_PDF_LOCAL_LAYOUT_RPC"
TIMINGS_ENV = "AIRD_PDF_LAYOUT_TIMINGS"


def padded_boxes(layout, geometry):
    if (abs(geometry.page_width_pt - layout["width"]) > 1
            or abs(geometry.page_height_pt - layout["height"]) > 1):
        raise ValueError("Cached layout does not match input PDF geometry")
    width, height = geometry.pixel_width, geometry.pixel_height
    gain = min(800 / width, 800 / height)
    left = round((800 - width * gain) / 2 - 0.1)
    top = round((800 - height * gain) / 2 - 0.1)
    boxes = []
    for box in layout["boxes"]:
        xyxy = box["xyxy"]
        if (len(xyxy) != 4 or any(not math.isfinite(v) or not 0 <= v <= 1 for v in xyxy)
                or xyxy[0] >= xyxy[2] or xyxy[1] >= xyxy[3]):
            raise ValueError("Invalid cached layout box")
        x0, y0, x1, y1 = xyxy
        boxes.append({"xyxy": [left + x0 * width * gain, top + y0 * height * gain,
                               left + x1 * width * gain, top + y1 * height * gain],
                      "cls": NAMES.index(box["type"]), "conf": 1.0})
    if not boxes or len(boxes) > 4096:
        raise ValueError("Invalid cached box count")
    return boxes


def rpc_handler(boxes):
    packed = msgpack.packb([{"boxes": boxes, "names": {str(i): name for i, name in enumerate(NAMES)}}],
                           use_bin_type=True)

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            if self.path != "/inference":
                self.send_error(404)
                return
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length <= MAX_REQUEST:
                    raise ValueError("Invalid message size")
                request = msgpack.unpackb(self.rfile.read(length), raw=False)
                images = request["image"]
                if request["imgsz"] != 800 or len(images) != 1 or not isinstance(images[0], bytes):
                    raise ValueError("Expected one BabelDOC 800px image")
            except (ValueError, TypeError, KeyError):
                self.send_error(400)
                return
            self.server.hits += 1
            self.send_response(200)
            self.send_header("Content-Type", "application/msgpack")
            self.send_header("Content-Length", str(len(packed)))
            self.end_headers()
            self.wfile.write(packed)

        def log_message(self, *_):
            pass

    return Handler


def wire_pdf2zh():
    from babeldoc.docvision.rpc_doclayout import RpcDocLayoutModel
    from pdf2zh_next import high_level

    original_config = high_level.BabelDOCConfig

    class Config(original_config):
        def __init__(self, *args, **kwargs):
            translating = kwargs.get("doc_layout_model") is None
            endpoint = os.environ.get(RPC_ENV)
            if translating and endpoint:
                kwargs["doc_layout_model"] = RpcDocLayoutModel(endpoint)
            super().__init__(*args, **kwargs)
            if not translating:
                return
            handle = self.doc_layout_model.handle_document

            def timed_layout(*args, **kwargs):
                iterator = iter(handle(*args, **kwargs))
                elapsed = 0.0
                pages = 0
                try:
                    while True:
                        started = perf_counter()
                        try:
                            value = next(iterator)
                        except StopIteration:
                            break
                        elapsed += perf_counter() - started
                        pages += 1
                        yield value
                finally:
                    iterator.close()
                    with open(os.environ[TIMINGS_ENV], "a", encoding="utf-8") as out:
                        out.write(json.dumps({"seconds": elapsed, "pages": pages}) + "\n")

            self.doc_layout_model.handle_document = timed_layout

    high_level.BabelDOCConfig = Config


def main():
    import pdf2zh_next.main

    if version("pdf2zh-next") != "2.10.2" or version("BabelDOC") != "0.7.1":
        raise RuntimeError("Layout launcher requires PDFMathTranslate-next 2.10.2 and BabelDOC 0.7.1")
    layout_path = os.environ.get("AIRD_PDF_LAYOUT_JSON")
    os.environ[TIMINGS_ENV] = str(Path.cwd() / "layout-timings.jsonl")
    if not layout_path:
        wire_pdf2zh()
        return pdf2zh_next.main.cli()

    import pymupdf
    from babeldoc.format.pdf.document_il.utils.raster_geometry import with_target_long_edge

    layout = json.loads(Path(layout_path).read_text(encoding="utf-8"))
    with pymupdf.open(sys.argv[-1]) as pdf:
        if len(pdf) != 1 or pdf[0].rotation or pdf[0].cropbox != pdf[0].mediabox:
            raise ValueError("Layout RPC requires an uncropped, unrotated single page")
        geometry = with_target_long_edge(pdf[0], 72, 800, normalize_rotation=True)
        boxes = padded_boxes(layout, geometry)
    with ThreadingHTTPServer(("127.0.0.1", 0), rpc_handler(boxes)) as server:
        server.hits = 0
        os.environ[RPC_ENV] = endpoint = f"http://127.0.0.1:{server.server_port}"
        sys.argv[1:1] = ["--rpc-doclayout", endpoint]
        wire_pdf2zh()
        thread = Thread(target=server.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True)
        thread.start()
        try:
            result = pdf2zh_next.main.cli()
        finally:
            server.shutdown()
            thread.join()
            Path("layout-rpc-hits.txt").write_text(str(server.hits), encoding="ascii")
        return result


if __name__ == "__mp_main__" and TIMINGS_ENV in os.environ and "AIRD_PDF_TRANSLATION_CHILD" not in os.environ:
    # Font and PDF writer grandchildren do not construct a translation configuration.
    os.environ["AIRD_PDF_TRANSLATION_CHILD"] = "1"
    wire_pdf2zh()
elif __name__ == "__main__":
    sys.exit(main())
