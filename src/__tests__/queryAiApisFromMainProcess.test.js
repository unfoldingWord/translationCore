/* eslint-env jest */
import http from 'http';
import {
  completeTokensFromMainProcess,
  getAvailableAiApiModelsFromMainProcess,
  queryAiApiFromMainProcess,
} from '../../electronite/queryAiApisFromMainProcess';

/**
 * Starts a local server with an OpenAI-compatible `/v1/models`, and optionally LM Studio's native
 * `/api/v1/models` (which has the sizes).
 * @param {boolean} lmStudio - serve the native API too (otherwise it's a 404)
 * @return {Promise<{baseUrl: string, close: function}>}
 */
async function startServer(lmStudio) {
  const server = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');

    if (req.url.startsWith('/v1/models')) {
      res.end(JSON.stringify({
        object: 'list',
        data: [
          {
            id: 'qwen/qwen3-4b-2507', object: 'model', owned_by: 'organization_owner',
          },
          {
            id: 'not-in-native-list', object: 'model', owned_by: 'organization_owner',
          },
        ],
      }));
    } else if (lmStudio && req.url === '/api/v1/models') {
      res.end(JSON.stringify({
        models: [
          { key: 'qwen/qwen3-4b-2507', size_bytes: 2279153300 },
          { key: 'other-model', size_bytes: 1 },
        ],
      }));
    } else {
      res.statusCode = 404;
      res.end(JSON.stringify({ error: 'not found' }));
    }
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise(resolve => server.close(resolve)),
  };
}

describe('getAvailableAiApiModelsFromMainProcess', () => {
  let server;

  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(async () => {
    server && await server.close();
    server = null;
    jest.restoreAllMocks();
  });

  test('adds the sizes from LM Studio\'s native API', async () => {
    server = await startServer(true);

    const models = await getAvailableAiApiModelsFromMainProcess({ baseUrl: server.baseUrl });

    expect(models).toEqual([
      {
        id: 'qwen/qwen3-4b-2507', object: 'model', owned_by: 'organization_owner', size: 2279153300,
      },
      { // no size reported for it
        id: 'not-in-native-list', object: 'model', owned_by: 'organization_owner',
      },
    ]);
  });

  test('lists the models without sizes when the server has no native API', async () => {
    server = await startServer(false);

    const models = await getAvailableAiApiModelsFromMainProcess({ baseUrl: server.baseUrl });

    expect(models.map(model => model.id)).toEqual(['qwen/qwen3-4b-2507', 'not-in-native-list']);
    expect(models.every(model => model.size === undefined)).toBe(true);
  });
});

/**
 * Starts a local server that records each request and answers it with `answer(path, body)`: an array of
 * SSE data objects for a stream, else a JSON object.
 * @param {function(string, Object): (Array<Object>|Object)} answer
 * @return {Promise<{baseUrl: string, close: function, requests: Array<{path: string, body: Object}>}>}
 */
async function startAiServer(answer) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let data = '';

    req.on('data', chunk => {
      data += chunk;
    });
    req.on('end', () => {
      const body = JSON.parse(data || '{}');
      requests.push({ path: req.url, body });
      const reply = answer(req.url, body);

      if (Array.isArray(reply)) {
        res.setHeader('Content-Type', 'text/event-stream');
        res.end(reply.map(chunk => `data: ${JSON.stringify(chunk)}\n\n`).join('') + 'data: [DONE]\n\n');
      } else {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(reply));
      }
    });
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise(resolve => server.close(resolve)),
    requests,
  };
}

describe('token probabilities, prefill and token completion', () => {
  let server;
  const lp = (token, logprob) => ({
    token, bytes: [...Buffer.from(token)], logprob, top_logprobs: [{ token, logprob }],
  });

  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(async () => {
    server && await server.close();
    server = null;
    jest.restoreAllMocks();
  });

  test('query with topLogprobs asks for them and collects them from the stream', async () => {
    server = await startAiServer(() => [
      { model: 'm', choices: [{ delta: { content: '"igle' }, logprobs: { content: [lp('"', -0.01), lp('igle', -0.2)] } }] },
      { model: 'm', choices: [{ delta: { content: 'sia",98' }, logprobs: { content: [lp('sia', -0.1)] } }] },
    ]);

    const answer = await queryAiApiFromMainProcess('q', {
      baseUrl: server.baseUrl, model: 'm', systemPrompt: 's', topLogprobs: 5,
    });

    expect(server.requests[0].body).toMatchObject({ logprobs: true, top_logprobs: 5 });
    expect(answer.replyText).toBe('"iglesia",98');
    expect(answer.tokenLogprobs.map(t => t.token)).toEqual(['"', 'igle', 'sia']);
  });

  test('query without topLogprobs neither asks for nor returns them', async () => {
    server = await startAiServer(() => [{ choices: [{ delta: { content: '"x",1' } }] }]);

    const answer = await queryAiApiFromMainProcess('q', { baseUrl: server.baseUrl, model: 'm' });

    expect(server.requests[0].body.logprobs).toBeUndefined();
    expect(answer.tokenLogprobs).toBeUndefined();
  });

  test('prefill is sent as a final assistant message', async () => {
    server = await startAiServer(() => [{ choices: [{ delta: { content: ' iglesia",80' } }] }]);

    await queryAiApiFromMainProcess('q', {
      baseUrl: server.baseUrl, model: 'm', systemPrompt: 's', prefill: '"la',
    });

    expect(server.requests[0].body.messages).toEqual([
      { role: 'system', content: 's' },
      { role: 'user', content: 'q' },
      { role: 'assistant', content: '"la' },
    ]);
  });

  test('completeTokensFromMainProcess applies the template, then continues after the token ids', async () => {
    server = await startAiServer(urlPath => (urlPath === '/apply-template' ?
      { prompt: '<prompt>' } :
      { content: ' iglesia', completion_probabilities: [{ bytes: [32, 105] }, { bytes: [103, 108] }] }));

    const messages = [{ role: 'system', content: 's' }, { role: 'user', content: 'q' }];

    const result = await completeTokensFromMainProcess({
      baseUrl: server.baseUrl, model: 'm', messages, tokenIds: [1, 2], maxTokens: 10,
    });

    expect(server.requests.map(r => r.path)).toEqual(['/apply-template', '/completion']);
    expect(server.requests[0].body).toEqual({
      model: 'm', messages, chat_template_kwargs: { enable_thinking: false },
    });
    expect(server.requests[1].body).toMatchObject({
      model: 'm', prompt: ['<prompt>', 1, 2], n_predict: 10, n_probs: 1,
    });
    expect(result).toEqual({ bytes: [32, 105, 103, 108], content: ' iglesia' });
  });

  test('completeTokensFromMainProcess rejects bad token ids', async () => {
    await expect(completeTokensFromMainProcess({
      baseUrl: 'http://127.0.0.1:1', messages: [{ role: 'user', content: 'q' }], tokenIds: ['a'],
    })).rejects.toThrow('integer tokenIds');
  });
});
