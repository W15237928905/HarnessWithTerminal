/** 只解析斜杠命令和第一个分隔符。保留 shell 引号内空格、制表符和 /send 的尾部空格。 */
export function parseCommand(line: string): { cmd: string; arg: string; terminalId?: string } {
  const [, head = '', arg = ''] = /^(\S+)(?:\s(.*))?$/s.exec(line.trimStart()) ?? [];
  const target = /^\/run@(.+)$/.exec(head)?.[1];
  if (target) return { cmd: '/run', terminalId: target, arg };
  return { cmd: head, arg: head === '/send' || head === '/run' ? arg : arg.trim() };
}

/** 多终端提案把目标直接显示在可编辑的输入行，避免审批后落到另一个 shell。 */
export function proposalLine(terminalId: string, currentId: string, text: string): string {
  const cmd = terminalId === currentId ? '/run' : '/run@' + terminalId;
  return cmd + ' ' + text;
}
