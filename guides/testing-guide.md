# Testing Guide

## QA 独立性

QA 必须独立读取 PRD / Issue / Acceptance Criteria，不得把 Dev self-test 当成 QA 结论。

## 测试范围

- 单元测试有效性。
- API 参数、错误码、鉴权、权限。
- E2E 主流程、异常流、边界值。
- 浏览器截图、控制台、网络错误。
- 缺陷修复后的回归。
