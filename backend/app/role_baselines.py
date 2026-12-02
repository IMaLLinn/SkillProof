"""Team-authored demonstration references, not measured occupational standards."""
from .catalog import DIMENSION_IDS

DEFAULT_BASELINE_WEIGHT = 10

ROLE_BASELINES = {
    role: dict(zip(DIMENSION_IDS, scores, strict=True))
    for role, scores in {
        'backend': (75, 65, 80, 70, 65, 70),
        'frontend': (75, 60, 50, 75, 50, 75),
        'algorithm': (80, 85, 55, 45, 75, 60),
        'qa': (70, 60, 65, 75, 60, 85),
    }.items()
}
