from decimal import Decimal
from itertools import product
from math import prod

import numpy as np
import pandas as pd

from inputs import label, number, records
from upstream.randomization import assign_factorial_runs


def run(payload):
    factors = records(payload["factors"], "factors", limit=12)
    names = [label(factor["name"], "factor.name") for factor in factors]
    if len(names) != len(set(names)):
        raise ValueError("factor names must be unique")
    levels = []
    for factor in factors:
        values = factor["levels"]
        if not isinstance(values, list) or not values:
            raise ValueError("each factor needs a list of levels")
        values = [label(value, "level") if isinstance(value, str) else number(value, "level")
                  for value in values]
        if len(values) != len(set(values)):
            raise ValueError("factor levels must be distinct")
        levels.append(values)
    blocks = payload["blocks"]
    if not isinstance(blocks, list) or not blocks:
        raise ValueError("blocks must list the block in execution order for each independent repeat")
    blocks = [label(block, "block") for block in blocks]
    if prod(map(len, levels)) * len(blocks) > 10000:
        raise ValueError("design exceeds 10000 candidate runs")
    seed = payload["seed"]
    if type(seed) is not int or not 0 <= seed < 2**32:
        raise ValueError("seed must be a nonnegative 32-bit integer")
    mixture = payload.get("mixture")
    components = []
    if mixture is not None:
        specified = mixture["components"]
        if (not isinstance(specified, list) or len(specified) < 2 or len(set(specified)) != len(specified)
                or not set(specified) <= set(names)):
            raise ValueError("mixture components must identify at least two unique factors")
        components = [names.index(component) for component in specified]
        total = Decimal(str(number(mixture["total"], "mixture.total")))
        if total <= 0 or any(number(value, "mixture level") < 0 for i in components for value in levels[i]):
            raise ValueError("mixture requires a positive total and nonnegative numeric levels")

    # Enumerate decoded factor levels before scheduling so a mixture is never treated as a factorial.
    combinations = [dict(zip(names, values)) for values in product(*levels)
                    if not components or sum(Decimal(str(values[i])) for i in components) == total]
    if not combinations:
        raise ValueError("no combination satisfies the mixture total")
    control = payload.get("control")
    if control is not None and control not in combinations:
        raise ValueError("control must match a feasible combination with all factor values specified")

    runs = []
    seeds = np.random.SeedSequence(seed).spawn(len(dict.fromkeys(blocks)))
    for block, child_seed in zip(dict.fromkeys(blocks), seeds):
        # Multiple independently prepared replicates can be interleaved within one physical block.
        plan = [{"replicate": repeat, "factors": combo, "control": combo == control}
                for repeat, name in enumerate(blocks, 1) if name == block for combo in combinations]
        scheduled = assign_factorial_runs(pd.DataFrame(plan), seed=child_seed).to_dict("records")
        for row in scheduled:
            row.update(block=block, run=len(runs) + 1)
            runs.append(row)
    return {"design": "constrained_mixture_grid" if components else "full_factorial",
            "factor_units": {name: factor.get("unit") for name, factor in zip(names, factors)},
            "mixture": mixture, "seed": seed, "combinations": len(combinations),
            "runs": runs}
