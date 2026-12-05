import os
from pathlib import Path
from aiohttp import web

import folder_paths
import nodes
import comfy.samplers
from server import PromptServer

NODE_CLASS_MAPPINGS = {}
NODE_DISPLAY_NAME_MAPPINGS = {}
WEB_DIRECTORY = "./web"

PLUGIN_DIR = Path(__file__).resolve().parent
MOBILE_DIR = (PLUGIN_DIR / "web" / "mobile").resolve()
ALLOWED_ASSET_EXTS = {".css", ".js", ".svg", ".png", ".json"}
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp"}


def _safe_list(folder_name: str) -> list[str]:
    try:
        return list(folder_paths.get_filename_list(folder_name))
    except Exception:
        return []


def _merged_lists(*names: str) -> list[str]:
    seen = set()
    out = []
    for name in names:
        for item in _safe_list(name):
            if item not in seen:
                seen.add(item)
                out.append(item)
    return sorted(out, key=str.lower)


def _get_clip_types() -> list[str]:
    try:
        cls = nodes.NODE_CLASS_MAPPINGS.get("CLIPLoader")
        if cls:
            req = cls.INPUT_TYPES().get("required", {})
            tp = req.get("type")
            if isinstance(tp, (tuple, list)) and isinstance(tp[0], (list, tuple)):
                return list(tp[0])
    except Exception:
        pass
    return ["stable_diffusion", "qwen_image", "flux", "sd3"]


def _has_route(path_prefix: str) -> bool:
    try:
        for route in PromptServer.instance.app.router.routes():
            info = getattr(route, "resource", None)
            canonical = getattr(info, "canonical", "") if info else ""
            if canonical.startswith(path_prefix):
                return True
    except Exception:
        pass
    return False


async def handle_mobile_index(request: web.Request) -> web.Response:
    index_path = MOBILE_DIR / "index.html"
    if not index_path.exists():
        return web.Response(status=404, text="Mobile UI not found")
    return web.Response(
        text=index_path.read_text(encoding="utf-8"),
        content_type="text/html",
        headers={"Cache-Control": "no-cache, no-store, must-revalidate"},
    )


async def handle_mobile_asset(request: web.Request) -> web.StreamResponse:
    filename = request.match_info.get("filename", "")
    if not filename or "/" in filename or "\\" in filename or ".." in filename:
        return web.Response(status=400, text="Invalid asset name")
    target = (MOBILE_DIR / filename).resolve()
    if target.parent != MOBILE_DIR or target.suffix.lower() not in ALLOWED_ASSET_EXTS or not target.is_file():
        return web.Response(status=404, text="Asset not found")
    return web.FileResponse(target, headers={"Cache-Control": "no-cache"})


async def handle_bootstrap(request: web.Request) -> web.Response:
    data = {
        "unets": _merged_lists("diffusion_models", "unet"),
        "clips": _merged_lists("text_encoders", "clip"),
        "vaes": _merged_lists("vae"),
        "checkpoints": _merged_lists("checkpoints"),
        "loras": _merged_lists("loras"),
        "samplers": list(getattr(comfy.samplers.KSampler, "SAMPLERS", ["euler", "dpmpp_2m"])),
        "schedulers": list(getattr(comfy.samplers.KSampler, "SCHEDULERS", ["simple", "normal", "karras"])),
        "clip_types": _get_clip_types(),
        "has_sd3_latent": "EmptySD3LatentImage" in nodes.NODE_CLASS_MAPPINGS,
        "has_lora_model_only": "LoraLoaderModelOnly" in nodes.NODE_CLASS_MAPPINGS,
        "has_autocomplete": _has_route("/pysssss/autocomplete"),
    }
    return web.json_response(data)


async def handle_recent(request: web.Request) -> web.Response:
    try:
        limit = int(request.query.get("limit", "30"))
    except ValueError:
        limit = 30
    limit = max(1, min(limit, 100))

    out_dir = Path(folder_paths.get_output_directory())
    items = []
    if out_dir.exists():
        for root, dirs, files in os.walk(out_dir):
            rel = Path(root).relative_to(out_dir)
            if len(rel.parts) >= 2:
                dirs[:] = []
            subfolder = "" if rel == Path(".") else rel.as_posix()
            for fname in files:
                if Path(fname).suffix.lower() not in IMAGE_EXTS:
                    continue
                fpath = Path(root) / fname
                try:
                    mtime = fpath.stat().st_mtime
                except OSError:
                    continue
                items.append({
                    "filename": fname,
                    "subfolder": subfolder,
                    "type": "output",
                    "mtime": mtime,
                })

    items.sort(key=lambda x: x["mtime"], reverse=True)
    return web.json_response({"images": items[:limit]})


def _register_routes() -> None:
    app = PromptServer.instance.app
    app.router.add_get("/mobile", handle_mobile_index)
    app.router.add_get("/mobile/", handle_mobile_index)
    app.router.add_get("/mobile/assets/{filename}", handle_mobile_asset)
    app.router.add_get("/mobile/api/bootstrap", handle_bootstrap)
    app.router.add_get("/mobile/api/recent", handle_recent)


_register_routes()
print("[ComfyUI-Mobile-QuickGen] Registered mobile UI routes at /mobile")
