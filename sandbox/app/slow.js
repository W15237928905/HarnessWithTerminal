// 每秒打印一行，直到被 Ctrl+C 中断。
// 用途：测试「接管 + 中断」——agent 起它之后终端会被占住，人需要接管才能停下。

let n = 0;
console.log('slow.js started. press Ctrl+C to stop.');

setInterval(() => {
  n += 1;
  console.log(`tick ${n}`);
}, 1000);
