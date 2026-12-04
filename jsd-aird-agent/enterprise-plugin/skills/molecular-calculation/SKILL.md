---
name: molecular-calculation
description: 对结构明确的材料单体和助剂用 RDKit 计算分子式、摩尔质量、估算 LogP 和 TPSA，匹配 SMARTS 官能团或比较分子结构相似度。
---

# 分子结构计算与筛选

从用户提供的 SMILES 或获授权的实际化学资料确认结构，保留来源、名称、电荷和立体信息。商品牌号或名称不能唯一确定结构时说明所缺资料。计算以单个明确分子为单位，组成不明的混合物、含占位符的重复单元和聚合物分子量分布需要各自的组成或实测信息。仅画结构时使用工作台现有 `smiles` 围栏。

用 UTF-8 JSON 提供 `molecules` 列表。输入已符合下列格式时，将原文件路径直接传给 `--input`。可选 `patterns` 为命名的 SMARTS 模式，`reference_smiles` 指定相似度参照。明确 SMARTS 含义，区分指定模式命中与实际材料反应活性。以下仅为输入格式示例。

```json
{"molecules":[{"label":"候选结构","smiles":"CCO"}],"patterns":[{"label":"与饱和碳相连的羟基","smarts":"[CX4][OX2H]"}],"reference_smiles":"CCCO"}
```

```bash
/usr/local/bin/python3 -EB /opt/jsd/research/cli.py molecule --input molecule-input.json --output molecule-result.json
```

返回原始和规范 SMILES、描述符、SMARTS 匹配结果、RDKit 版本及可选相似度。相似度为包含手性的 Morgan 位指纹（半径 2，2048 位）Tanimoto。回答前读取输出 JSON，使用输入标签，核对所报数值并保留每条失败记录。结构来源未给化合物名称且用户未要求命名时，仅使用原标签和 SMILES。LogP 是结构估算值。相似度可用于候选排序，配方相容性、黏度和固化性能另以实测或经验证的模型判断。用户需要文件时用 `present` 交付结果。
