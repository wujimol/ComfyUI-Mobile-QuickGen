"""Let KJ weight the prompt while ComfyUI encodes MossRef's vision inputs."""
import nodes
import node_helpers
import torch


class _ReferenceClip:
    def __init__(self, clip, images, image_strength):
        self.clip = clip
        self.images = images
        self.image_strength = image_strength
        self.biases = []

    def tokenize(self, text):
        # KJ tokenizes the clean caption first, then individual phrases. Both
        # MOSS templates have the same text suffix. KJ aligns that suffix to
        # the encoded length, accounting for all expanded picture tokens.
        self.prompt = text
        return self.clip.tokenize(text)

    def encode_from_tokens_scheduled(self, tokens):
        encoder = nodes.NODE_CLASS_MAPPINGS["TextEncodeMOSSImageEdit"]
        cond, = encoder.execute(clip=self.clip, prompt=self.prompt.strip(),
                                edit_format="ai-toolkit", images=self.images,
                                image_strength=self.image_strength).result
        # Keep image bias separate. KJ writes a fresh bias for emphasized words.
        bias = cond[0][1].get("context_attention_bias")
        if bias is None or bias.shape[1] != cond[0][0].shape[1]:
            raise ValueError("MossRef requires ComfyUI MOSS vision attention bias support")
        self.biases.append(bias)
        return [[emb, {k: v for k, v in meta.items() if k != "context_attention_bias"}]
                for emb, meta in cond]


class MossRefWeight:
    CATEGORY = "MOSS/Studio"
    FUNCTION = "encode"
    RETURN_TYPES = ("MODEL", "CONDITIONING")

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "model": ("MODEL",), "clip": ("CLIP",),
                "text": ("STRING", {"multiline": True}),
                "strength": ("FLOAT", {"default": 1.0, "min": 0.0, "max": 4.0}),
                "image_strength": ("FLOAT", {"default": 0.05, "min": 0.001, "max": 0.999}),
                "image_0": ("IMAGE",),
            },
            "optional": {"image_1": ("IMAGE",), "image_2": ("IMAGE",)},
        }

    def encode(self, model, clip, text, strength, image_strength, image_0, **extra):
        images = {"image_0": image_0, **extra}
        proxy = _ReferenceClip(clip, images, image_strength)
        weight = nodes.NODE_CLASS_MAPPINGS.get("MossImagePromptWeight")
        if not weight:
            raise ValueError("Install or update ComfyUI-KJNodes for MOSS weights")
        patched, cond = weight.execute(clip=proxy, model=model, text=text, strength=strength).result
        vision = torch.cat(proxy.biases, dim=1)
        words = cond[0][1].get("context_attention_bias")
        if words is not None:
            vision = torch.where(vision < 0, vision, words.to(vision))
        return patched, node_helpers.conditioning_set_values(cond, {"context_attention_bias": vision})
