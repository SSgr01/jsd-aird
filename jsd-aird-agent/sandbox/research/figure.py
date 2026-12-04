from collections import defaultdict
from statistics import mean, stdev

from matplotlib.backends.backend_agg import FigureCanvasAgg
from matplotlib.figure import Figure
from matplotlib import rc_context

from inputs import label, number, records


COLORS = ("#17618a", "#b04b20", "#27745b", "#754883", "#665422", "#78474a")
MARKERS = ("o", "s", "^", "D", "v", "P")


def summarize(rows, trend):
    batches = defaultdict(lambda: defaultdict(list))
    missing = defaultdict(int)
    for row in records(rows, "rows"):
        group = label(row["group"], "group")
        x = number(row["x"], "x") if trend else None
        batch = label(row["batch"], "batch")
        values = batches[(group, x)][batch]
        if row["value"] is None:
            missing[(group, x)] += 1
        else:
            values.append(number(row["value"], "value"))

    summary = []
    for (group, x), units in sorted(batches.items()):
        points = [{"batch": name, "mean": mean(values), "reads": len(values)}
                  for name, values in sorted(units.items()) if values]
        values = [point["mean"] for point in points]
        summary.append({"group": group, "x": x, "n": len(values), "missing": missing[(group, x)],
                        "mean": mean(values) if values else None, "sd": stdev(values) if len(values) > 1 else None,
                        "batches": points})
    return summary


def draw(axis, summary, groups, trend):
    grid = sorted({row["x"] for row in summary}) if trend else []
    for index, group in enumerate(groups):
        series = {row["x"]: row for row in summary if row["group"] == group}
        color, marker = COLORS[index], MARKERS[index]
        if trend:
            centers = [series.get(x, {}).get("mean") for x in grid]
            axis.plot(grid, [value if value is not None else float("nan") for value in centers],
                      color=color, marker=marker, linewidth=1.5, label=group, zorder=3)
        for x, row in series.items():
            if not row["n"]:
                continue
            pos = x if trend else index
            if row["sd"] is not None:
                axis.errorbar(pos, row["mean"], yerr=row["sd"], color=color, capsize=4,
                              fmt="none" if trend else "_", markersize=16, zorder=3)
            elif not trend:
                axis.plot(pos, row["mean"], marker="_", color=color, markersize=16, zorder=3)
            axis.scatter([pos] * row["n"], [point["mean"] for point in row["batches"]],
                         marker=marker, facecolors="none", edgecolors=color, alpha=0.65, zorder=2)
    if trend:
        axis.legend(frameon=False)
    else:
        axis.set_xticks(range(len(groups)), groups)


def run(payload, target):
    kind = payload["kind"]
    if kind not in ("comparison", "trend"):
        raise ValueError("kind must be comparison or trend")
    if target.suffix.lower() not in (".png", ".svg", ".pdf"):
        raise ValueError("figure output must use .png, .svg or .pdf")
    trend = kind == "trend"
    title = label(payload["title"], "title")
    y_label = label(payload["y_label"], "y_label")
    x_label = label(payload["x_label"], "x_label") if trend else None
    summary = summarize(payload["rows"], trend)
    groups = sorted({row["group"] for row in summary})
    if len(groups) > len(COLORS) or not any(row["n"] for row in summary):
        raise ValueError("figure requires observed values and at most six groups")
    with rc_context({"font.family": ["DejaVu Sans", "WenQuanYi Zen Hei"], "axes.unicode_minus": False,
                     "axes.spines.top": False, "axes.spines.right": False, "axes.titlelocation": "left",
                     "svg.fonttype": "path"}):
        figure = Figure(figsize=(7.2, 4.6), layout="constrained")
        FigureCanvasAgg(figure)
        axis = figure.subplots()
        draw(axis, summary, groups, trend)
        axis.set(title=title, ylabel=y_label, xlabel=x_label or "")
        axis.set_axisbelow(True)
        axis.grid(axis="y", color="#dddddd", linewidth=0.65)
        figure.supxlabel("空心点为批次均值  |  汇总为均值 ± 样本标准差", fontsize=9)
        figure.savefig(target, dpi=300)
    return {"kind": kind, "title": title, "y_label": y_label, "x_label": x_label,
            "summary": summary, "replicate_unit": "batch", "error_bars": "sample SD of batch means",
            "technical_repeats": "averaged within group, x and batch; null readings omitted and counted"}
