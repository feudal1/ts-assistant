"""Local exact-solid engine for Feudal3D. Immutable STEP bases + editable operation history."""
import argparse
import gzip
import json
import math
import os
from pathlib import Path
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import FreeCAD as App
import Part

LOCK = threading.RLock()
ROOT = None
CACHE = {}
ALLOWED = {"http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:5174", "http://127.0.0.1:5174"}

def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))

def atomic_json(path, data):
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, path)

def manifest():
    return read_json(ROOT / "manifest.json")

def definition(part_id):
    entry = manifest()["parts"].get(part_id)
    if not entry:
        raise ValueError("零件不存在")
    return entry

def vec(values):
    if not isinstance(values, list) or len(values) != 3 or not all(isinstance(v, (float, int)) and math.isfinite(v) for v in values):
        raise ValueError("坐标必须是三个有限数值")
    return App.Vector(*values)

def positive(value):
    if not isinstance(value, (float, int)) or not math.isfinite(value) or not 0.00001 < value <= 100000:
        raise ValueError("尺寸必须大于 0 且不超过 100000 mm")
    return value

def build(base, operations):
    if not isinstance(operations, list) or len(operations) > 500:
        raise ValueError("特征列表无效")
    shape = base.copy()
    for op in operations:
        kind = op.get("type")
        if kind in ("cutCylinder", "addCylinder", "cutBox", "addBox"):
            origin = vec(op["origin"])
            axis = vec(op.get("axis", [0, 0, 1]))
            if axis.Length < 0.999e-8:
                raise ValueError("方向向量不能为零")
            axis.normalize()
            if kind.endswith("Cylinder"):
                tool = Part.makeCylinder(positive(op["diameter"]) / 2, positive(op["depth"]), origin, axis)
            else:
                dims = op["size"]
                tool = Part.makeBox(*(positive(v) for v in dims), origin, axis)
            before = shape.Volume
            before_area = shape.Area
            shape = shape.cut(tool) if kind.startswith("cut") else shape.fuse(tool)
            if abs(shape.Volume - before) <= max(1e-7, abs(before) * 1e-12) and abs(shape.Area - before_area) < 1e-7:
                raise ValueError("该特征没有改变实体，请检查位置、方向和深度")
        elif kind == "extrudeFace":
            face_id = op.get("face")
            if not isinstance(face_id, int) or not 1 <= face_id <= len(shape.Faces):
                raise ValueError("请选择有效曲面")
            axis = vec(op["axis"])
            if axis.Length < 1e-8:
                raise ValueError("方向向量不能为零")
            axis.normalize()
            solid = shape.Faces[face_id - 1].extrude(axis * positive(op["depth"]))
            if shape.Solids:
                shape = shape.fuse(solid)
            else:
                remaining = [f for i, f in enumerate(shape.Faces) if i != face_id - 1]
                shape = Part.makeCompound([solid] + remaining) if remaining else solid
        elif kind in ("fillet", "chamfer"):
            indices = op.get("edges", [])
            if not indices or any(not isinstance(i, int) or i < 1 or i > len(shape.Edges) for i in indices):
                raise ValueError("请选择当前实体的有效边编号")
            edges = [shape.Edges[i - 1] for i in indices]
            shape = shape.makeFillet(positive(op["radius"]), edges) if kind == "fillet" else shape.makeChamfer(positive(op["radius"]), edges)
        else:
            raise ValueError("不支持的实体特征：" + str(kind))
        if shape.isNull() or not shape.Faces or not shape.isValid():
            raise ValueError("运算不能生成有效实体；原零件未改变")
    return shape

def mesh(shape):
    positions, indices, groups, faces = [], [], [], []
    for i, face in enumerate(shape.Faces):
        vertices, triangles = face.tessellate(0.05)
        offset = len(positions) // 3
        start = len(indices)
        for v in vertices:
            positions.extend([v.x, v.y, v.z])
        for tri in triangles:
            indices.extend(offset + n for n in tri)
        groups.append({"start": start, "count": len(indices) - start, "face": i + 1})
        u0, u1, v0, v1 = face.ParameterRange
        normal = face.normalAt((u0 + u1) / 2, (v0 + v1) / 2)
        c = face.CenterOfMass
        faces.append({"id": i + 1, "type": type(face.Surface).__name__, "areaMm2": face.Area, "center": [c.x, c.y, c.z], "normal": [normal.x, normal.y, normal.z]})
    return {"positions": positions, "indices": indices, "groups": groups, "faces": faces}

def load(part_id):
    if part_id in CACHE:
        return CACHE[part_id]
    entry = definition(part_id)
    step = (ROOT / entry["stepFile"]).resolve()
    if not step.is_relative_to(ROOT.resolve()):
        raise ValueError("非法零件路径")
    base = Part.read(str(step))
    if base.isNull() or not base.Faces or not base.isValid():
        raise ValueError("导入的 STEP 不是有效实体")
    history = ROOT / "parts" / (part_id + ".features.json")
    state = read_json(history) if history.exists() else {"revision": 0, "operations": []}
    shape = build(base, state["operations"])
    item = {"entry": entry, "base": base, "shape": shape, "state": state, "mesh": mesh(shape)}
    CACHE[part_id] = item
    return item

def payload(part_id):
    item = load(part_id)
    s, base = item["shape"], item["base"]
    source_volume = item["entry"].get("sourceVolumeMm3", 0)
    b = s.BoundBox
    return {"id": part_id, "revision": item["state"]["revision"], "operations": item["state"]["operations"], "mesh": item["mesh"],
            "volumeMm3": sum(x.Volume for x in s.Solids), "solidCount": len(s.Solids), "shellCount": len(s.Shells), "faceCount": len(s.Faces), "edgeCount": len(s.Edges), "valid": s.isValid(),
            "bboxMm": [b.XMin, b.YMin, b.ZMin, b.XMax, b.YMax, b.ZMax],
            "baseVolumeMm3": sum(x.Volume for x in base.Solids), "sourceVolumeMm3": source_volume,
            "baseVolumeDifferenceMm3": sum(x.Volume for x in base.Solids) - source_volume,
            "sourceFeatures": item["entry"].get("sourceFeatures", [])}

def update(part_id, request):
    item = load(part_id)
    if request.get("revision") != item["state"]["revision"]:
        raise ValueError("零件已被更新，请重新加载后编辑")
    operations = request.get("operations")
    new_shape = build(item["base"], operations)
    new_mesh = mesh(new_shape)
    state = {"revision": item["state"]["revision"] + 1, "operations": operations}
    history = ROOT / "parts" / (part_id + ".features.json")
    versions = ROOT / "revisions" / part_id
    versions.mkdir(parents=True, exist_ok=True)
    atomic_json(versions / (str(item["state"]["revision"]) + ".json"), item["state"])
    atomic_json(history, state)
    item.update(shape=new_shape, state=state, mesh=new_mesh)
    return payload(part_id)

class Handler(BaseHTTPRequestHandler):
    def allowed(self):
        return self.headers.get("Origin") in ALLOWED or self.headers.get("Origin") is None

    def respond(self, data, status=200):
        content = gzip.compress(json.dumps(data, ensure_ascii=False, allow_nan=False).encode("utf-8"))
        self.send_response(status)
        origin = self.headers.get("Origin")
        if origin in ALLOWED:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Encoding", "gzip")
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        self.wfile.write(content)

    def do_OPTIONS(self):
        if not self.allowed():
            return self.respond({"error": "Origin rejected"}, 403)
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", self.headers.get("Origin", ""))
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_GET(self):
        if not self.allowed():
            return self.respond({"error": "Origin rejected"}, 403)
        try:
            with LOCK:
                if self.path == "/health":
                    data = {"ok": True, "kernel": "OpenCascade / FreeCAD", "project": str(ROOT)}
                elif self.path == "/manifest":
                    data = manifest()
                elif self.path.startswith("/part/"):
                    data = payload(self.path.split("/")[-1])
                else:
                    return self.respond({"error": "Not found"}, 404)
            self.respond(data)
        except Exception as e:
            self.respond({"error": str(e)}, 400)

    def do_POST(self):
        if not self.allowed():
            return self.respond({"error": "Origin rejected"}, 403)
        try:
            size = int(self.headers.get("Content-Length", 0))
            if not 0 < size < 2000000:
                raise ValueError("请求大小无效")
            request = json.loads(self.rfile.read(size))
            with LOCK:
                if self.path.startswith("/part/"):
                    result = update(self.path.split("/")[-1], request)
                elif self.path.startswith("/export/"):
                    part_id = self.path.split("/")[-1]
                    item = load(part_id)
                    destination = ROOT / "edited" / (part_id + "-r" + str(item["state"]["revision"]) + ".step")
                    destination.parent.mkdir(exist_ok=True)
                    item["shape"].exportStep(str(destination))
                    result = {"path": str(destination)}
                else:
                    return self.respond({"error": "Not found"}, 404)
            self.respond(result)
        except Exception as e:
            self.respond({"error": str(e)}, 400)

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--project", required=True)
    parser.add_argument("--port", type=int, default=8796)
    args = parser.parse_args()
    ROOT = Path(args.project).resolve()
    ThreadingHTTPServer(("127.0.0.1", args.port), Handler).serve_forever()
