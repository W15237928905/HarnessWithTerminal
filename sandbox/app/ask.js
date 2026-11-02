// 一个交互式小程序：会停下来等人输入。
// 用途：测试「进程在等输入」的判定，以及「再调一次 bash 就是在给它输入」。
//
//   node app/ask.js
//   你的名字？ <输入>
//   你好，<输入>

import readline from 'node:readline/promises';

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const name = await rl.question('你的名字？ ');
console.log(`你好，${name}`);
rl.close();
