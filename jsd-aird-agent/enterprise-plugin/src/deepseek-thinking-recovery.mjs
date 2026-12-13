function missingThinking(chunk) {
  if (chunk.type !== 'finish' || chunk.reason.kind !== 'error') return false;
  const { code, status, message } = chunk.reason.failure;
  return code === 'INVALID_REQUEST' && (status === undefined || status === 400)
    && message.includes('content[].thinking') && message.includes('must be passed back');
}

function withoutThinking(message) {
  if (message.role !== 'assistant') return [message];
  const content = message.content.filter(block => block.type !== 'reasoning');
  if (content.length === message.content.length) return [message];
  if (content.length === 0) return [];
  // Replay metadata indexes the original content blocks.
  const { replayState: _replayState, ...source } = message.source;
  return [{ ...message, content, source }];
}

/** Recover a rejected Messages request before any output can be committed. */
export async function* recoverDeepSeekThinking(options, stream, retry) {
  let started = false;
  let rejection;
  for await (const chunk of stream) {
    if (!started && options.reasoningEffort !== 'off' && !options.signal?.aborted && missingThinking(chunk)
      && options.messages?.some(message => message.role === 'tool')) {
      rejection = chunk;
      break;
    }
    started = true;
    yield chunk;
  }
  if (!rejection) return;
  if (options.signal?.aborted) {
    yield rejection;
    return;
  }
  yield* retry({ ...options, reasoningEffort: 'off', messages: options.messages.flatMap(withoutThinking) });
}
