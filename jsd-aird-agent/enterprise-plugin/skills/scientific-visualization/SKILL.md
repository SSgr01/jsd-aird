---
name: scientific-visualization
description: 从实验数值生成配方对照、批次波动、老化趋势等可复查的报告图，保留批次、单位、误差线和缺失值。适用于生成或导出科研图表。
---

# 科研绘图与报告图

先读取用户上传的数据或获授权的固定版本记录，确认指标、单位、组别、独立批次、测量条件及来源位置。用 `experiment-comparison` 核对跨实验可比性。缺失填 `null`，保留实际零值。来自原始图片的估读标明为估计；用户要精确曲线时使用原始数值。不同测法或条件只有能解释口径时才放在同一比较图。只有用户需要生成或导出图时使用下列模板。

输入已符合下列 JSON 格式时，将原文件路径直接传给 `--input`。其他格式在任务目录用代码转换，逐行核对组别、时间、批次、重复读数、数值及空值，保留源表行或原文引用。`kind` 用 `comparison` 比较分类组，或用 `trend` 比较数值时间、剂量等。`y_label` 和趋势图的 `x_label` 写出量和单位。输入示例中的值只演示结构。

```json
{"kind":"trend","title":"老化后强度","x_label":"老化时间 (h)","y_label":"拉伸强度 (MPa)","rows":[{"group":"基准","x":0,"batch":"B01","value":18.2}]}
```

```bash
/usr/local/bin/python3 -EB /opt/jsd/research/cli.py figure --input figure-input.json --output figure-summary.json --figure figure.png
```

模板支持 PNG、SVG、PDF，最多六组。趋势图在组间共同横坐标上的缺失位置断线，缺失位置无符号。独立批次内的技术读数先平均，空心符号是批次均值，汇总为均值和批次间样本标准差。只有一个有效批次时没有 SD。回答前读取输出 JSON，从指定组别和时间点提取有效批次数 `n`、`mean`、`sd` 和 `missing`，并用 `present` 交付已生成文件。置信区间或其他统计口径另行按实际设计计算并标明方法。
