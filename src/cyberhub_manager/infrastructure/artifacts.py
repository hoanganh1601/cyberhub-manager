"""Read trusted local model artifacts with strict class allowlisting."""

import pickle

_ALLOWED_MODULE_PREFIXES = (
    "cyberhub_manager.application.services.forecasting",
    "sklearn.",
    "numpy.",
    "scipy.",
)

_ALLOWED_EXACT: dict[str, frozenset[str]] = {
    "builtins": frozenset({
        "bool",
        "bytearray",
        "bytes",
        "complex",
        "dict",
        "float",
        "frozenset",
        "int",
        "list",
        "object",
        "range",
        "set",
        "slice",
        "str",
        "tuple",
    }),
    "collections": frozenset({"OrderedDict", "defaultdict"}),
    "copyreg": frozenset({"_reconstructor"}),
    "datetime": frozenset({"date", "datetime", "time", "timedelta", "timezone"}),
    "numpy": frozenset({"dtype", "ndarray"}),
}


class ForecastUnpickler(pickle.Unpickler):
    """Unpickler that maps legacy module paths and blocks arbitrary code execution."""

    def __init__(self, stream, *, module_aliases):
        super().__init__(stream)
        self._module_aliases = module_aliases

    def find_class(self, module, name):
        for legacy, current in self._module_aliases.items():
            if module == legacy or module.startswith(legacy + "."):
                module = current + module[len(legacy):]
                break
        if self._is_allowed(module, name):
            return super().find_class(module, name)
        raise pickle.UnpicklingError(
            f"Blocked disallowed class in forecast artifact: {module}.{name}"
        )

    @staticmethod
    def _is_allowed(module: str, name: str) -> bool:
        if any(
            module == prefix.rstrip(".") or module.startswith(prefix)
            for prefix in _ALLOWED_MODULE_PREFIXES
        ):
            return True
        allowed_names = _ALLOWED_EXACT.get(module)
        return allowed_names is not None and name in allowed_names
