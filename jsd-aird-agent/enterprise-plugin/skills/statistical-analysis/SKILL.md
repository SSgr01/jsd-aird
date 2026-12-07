---
name: statistical-analysis
description: 比较配方或工艺的实验结果，按独立批次估计差值和置信区间，并核对工程阈值。适用于有重复读数的配对或独立两组比较。
---

# 实验统计

先核对指标、单位、条件和实验单位。同一制备批次的重复读数先求批次均值。只有设计明确建立一对一对应关系时才配对，例如同一独立日期区组内各制备一个 A、B 批次。按对应键对齐配对，列出无有效值和未配对批次。没有批次身份时先说明独立样本数无法确认。

在任务目录准备 JSON。每行是一条技术读数，缺失用 `null`。同一组的 `batch` 标识独立单位；配对时两组用相同的对应键。方向固定为 treatment 减 baseline，阈值与差值采用同一单位。

```json
{"design":"paired","baseline":"A","treatment":"B","unit":"MPa","rows":[{"group":"A","batch":"D1","value":19},{"group":"B","batch":"D1","value":22}],"target":{"bound":"at_least","difference":2.5}}
```

`design` 为 `paired` 或 `independent`，`confidence` 默认 0.95。`target` 可省略，方向可选 `at_least` 或 `at_most`。在隔离沙箱执行并读取 JSON 的实际结果。

```bash
/usr/local/bin/python3 -EB /opt/jsd/research/cli.py statistics --input statistics-input.json --output statistics-result.json
```

报告独立样本数、差值、区间、阈值判断和决定会受哪些缺口影响。配对用批次差值的 t 区间，独立组用 Welch t 区间。诊断是对配对差值或各组批次均值的 Shapiro–Wilk 筛查，小样本时结合实验设计与分布判断。区间不可估或跨工程阈值时，阈值结论仍未确定。更复杂的设计按实际实验单位选择模型，这个两组命令只适用于上述两种设计。
