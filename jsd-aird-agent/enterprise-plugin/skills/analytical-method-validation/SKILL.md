---
name: analytical-method-validation
description: 判断材料检测方法是否适合特定用途，处理 HPLC、GC 等常规方法的校准、加标回收、重复性或方法变更验证。适用于验证方案和已有验证数据复核。
---

# 分析方法验证

先确认检测对象、基质、分析物、方法版本、预期用途和浓度范围。验收判据引用用户提供或业务系统已授权的适用文件。缺限值时给数值与待确认项。已有批次与规格的比较使用 `quality-review`。

制定方案时按本次用途选择会影响判断的验证项目。根据实际数据和方法变更检查基质干扰、校准和范围、准确度、重复性；低水平测定按要求补证定量能力，方法转移按批准方案补做比较。区分独立前处理与同一制备的重复进样。未提供验证数据时交付方案和所需记录，数值检查只用原始观测。

沙箱 CLI 提供含截距的非加权线性拟合、各点残差和回算偏差，以及按加标水平和基质分组的回收率、均值偏差、重复性 RSD。输入已符合下列 JSON 格式时，将原文件路径直接传给 `--input`。其他格式用代码转换并核对原始数值和每条独立制备的编号。`level`、`added` 和 `found` 使用同一浓度单位；`response` 保留原始响应尺度。`found` 是扣除未加标本底后的净回收量，保留依据。每个 `prep` 对应独立制备，同一组只用一个加标水平。可只提交 `calibration` 或 `recovery`，校准至少三种正浓度。

```json
{"method":"HPLC 方法编号及版本","matrix":"指定树脂基质","unit":"mg/kg","calibration":[{"level":1,"response":12},{"level":2,"response":22},{"level":3,"response":32}],"recovery":[{"group":"树脂 / 10 mg/kg","prep":"P01","added":10,"found":9.8},{"group":"树脂 / 10 mg/kg","prep":"P02","added":10,"found":10.2}],"limits":{}}
```

`limits` 可按已确认口径提供 `calibration_abs_bias_pct`、`recovery_mean_abs_bias_pct` 和 `repeatability_rsd_pct`。CLI 不代入默认值；空白水平不计算百分比偏差，单个独立制备仅提供描述值。保留报告中的逐点结果。遇到曲率、异方差、明显残差或范围边缘偏差，解释单一 R² 的局限，并按预定分析方法安排进一步验证。

```bash
/usr/local/bin/python3 -EB /opt/jsd/research/cli.py method-validation --input method-input.json --output method-validation.json
```

回答前读取输出 JSON，按其中的逐点和分组结果交付数值检查、依据、问题及待补证项目。判据采用绝对偏差时，用偏差幅度与限值比较。区分校准空白和验证的正浓度范围。设备、人员、日期变化与方法适用性如无对应验证仍待确认。有文件交付需求时使用 `present`。实验室批准与质量放行沿用原有权限和业务流程。
