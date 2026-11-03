// 注意：这个文件里有一个故意留下的 bug，用来演示「agent 定位并修复失败测试」。
// 不要直接改这里——demo 时会观察 agent 如何自己发现它。

export function add(a, b) {
  return a + b;
}

export function mul(a, b) {
  // BUG: 这里应该是 a * b
  return a + b;
}
