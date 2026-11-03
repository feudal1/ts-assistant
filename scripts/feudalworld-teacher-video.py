"""Data-only adapter for python-tools/phil_video's existing clear-board/Tianjin voice pipeline.

No model-generated Python is executed. Each job has its own output folder.
"""
from __future__ import annotations
import argparse
import importlib.util
import json
import sys
from pathlib import Path


def load_module(name, source):
    spec = importlib.util.spec_from_file_location(name, source)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def run(job: Path, repo: Path, preview=False):
    template = repo / "phil_video" / "matrix_axb"
    sys.path.insert(0, str(template))
    engine = load_module("teacher_clear", template / "make_clear.py")
    from PIL import ImageDraw
    import imageio_ffmpeg

    data = json.loads((job / "lesson.json").read_text(encoding="utf-8"))
    scenes = data["scenes"]
    engine.ROOT = job
    engine.AUDIO = job / "audio"
    engine.OUT = job / "clear"
    engine.SLIDE = engine.OUT / "slides"
    engine.PREV = engine.OUT / "preview"
    engine.FFMPEG = Path(imageio_ffmpeg.get_ffmpeg_exe())
    engine.BOARDS = {}
    script = {"meta": {"title": data["title"], "outfile": "lesson.mp4"}, "chapters": []}
    for i, scene in enumerate(scenes):
        no = f"{i+1:02d}"
        script["chapters"].append({"no": no, "title": scene["title"], "sentences": scene["sentences"]})
        engine.BOARDS[no] = [{"at": 0, "step": scene["title"], "caption": scene["caption"],
                              "math": [(tex, engine.CREAM) for tex in scene.get("math", [])],
                              "bullets": [(str(j+1), line, "") for j, line in enumerate(scene.get("points", []))]}]
    original_compose = engine.compose_board

    def compose(no, title, board, **kwargs):
        image = original_compose(no, title, board, **kwargs).convert("RGBA")
        # Replace the template's course-specific header; all formula/body layout stays native.
        image.paste(engine.gradient().crop((0, 0, engine.W, 82)), (0, 0))
        draw = ImageDraw.Draw(image)
        engine.shadow_text(draw, (88, 48), "FeudalWorld · 河湾学堂", engine.font("msyh.ttc", 26), engine.DIM, anchor="lt")
        return image.convert("RGB")

    engine.compose_board = compose

    def card(title, lines):
        # Split prose into short lines; formulas remain on the chapter's math boards.
        chunks = [line[i:i+32] for line in lines for i in range(0, len(line), 32)]
        if len(chunks) > 7:
            raise ValueError("卡片内容过长，请缩短讲稿或题面")
        return compose("课堂", title[:26], {"step": title[:35], "caption": "日语旁白 · 中文字幕 · 公式板书",
                       "bullets": [(str(i+1), text, "") for i, text in enumerate(chunks)]})

    engine.card_title = lambda meta: card(data["title"], ["围绕当前习题讲清思路、推导和易错点", "看完后返回学堂，独立作答并交给教师验收"])
    engine.card_end = lambda meta: card("课堂小结", data["summary"])
    engine.card_problems = lambda: card("课后独立作答（不含答案）", [data["exercise"]])
    (job / "script.json").write_text(json.dumps(script, ensure_ascii=False), encoding="utf-8")
    engine.main(preview=True)
    if preview:
        return
    tts = load_module("teacher_tts", template / "tts_batch.py")
    tts.ROOT = job
    tts.AUDIO_DIR = engine.AUDIO
    print("TEACHER_STAGE:tts", flush=True)
    tts.main()
    print("TEACHER_STAGE:encoding", flush=True)
    engine.main(preview=False)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser()
    parser.add_argument("--job", required=True, type=Path)
    parser.add_argument("--repo", required=True, type=Path)
    parser.add_argument("--preview", action="store_true")
    args = parser.parse_args()
    run(args.job.resolve(), args.repo.resolve(), args.preview)
