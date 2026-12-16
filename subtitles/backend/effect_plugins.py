from typing import Any, Callable

# Pluggable visual effect hook registry for future RGBA subtitle effects.
# Stages: "before_backdrop" | "after_backdrop" | "before_text" | "after_text" | "post_motion"
#
# Example to add a future feature in 10 lines without modifying core renderer:
#   @register_rgba_effect("neon_flicker", stage="post_motion")
#   def _neon_flicker(patch, ctx):
#       ...
#       return patch
EffectHook = Callable[[Any, dict[str, Any]], Any]

_HOOKS: dict[str, list[tuple[str, EffectHook]]] = {
    "before_backdrop": [],
    "after_backdrop": [],
    "before_text": [],
    "after_text": [],
    "post_motion": [],
}


def register_rgba_effect(name: str, stage: str = "after_text") -> Callable[[EffectHook], EffectHook]:
    if stage not in _HOOKS:
        raise ValueError(f"Unknown effect stage '{stage}'. Valid: {list(_HOOKS)}")

    def decorator(fn: EffectHook) -> EffectHook:
        _HOOKS[stage] = [(n, f) for (n, f) in _HOOKS[stage] if n != name]
        _HOOKS[stage].append((name, fn))
        return fn

    return decorator


def run_rgba_effects(stage: str, patch: Any, ctx: dict[str, Any]) -> Any:
    for _, fn in _HOOKS.get(stage, ()):
        out = fn(patch, ctx)
        if out is not None:
            patch = out
    return patch


def list_registered_effects() -> dict[str, list[str]]:
    return {stage: [name for name, _ in items] for stage, items in _HOOKS.items()}
