const http = require('http');
const https = require('https');

/**
 * Builds the authorization headers for an LM Studio request.
 *
 * @param {string} [apiToken] - API token to send as a bearer token. Ignored when empty.
 * @returns {Object} Headers to merge into the request headers (empty when no token is given)
 */
function getAuthHeaders(apiToken) {
  const token = typeof apiToken === 'string' ? apiToken.trim() : '';

  if (!token) {
    return {};
  }

  // tokens may already carry a scheme prefix (e.g. 'Bearer abc')
  const value = /^\S+\s+\S/.test(token) ? token : `Bearer ${token}`;
  return { Authorization: value };
}

/**
 * Copies options with the API token masked so it is never written to the logs.
 *
 * @param {Object} [options={}] - Configuration options
 * @returns {Object} Options safe to log
 */
function redactOptions(options = {}) {
  if (!options.apiToken) {
    return options;
  }

  return {
    ...options,
    apiToken: '***',
  };
}

/**
 * Makes a GET request to an LM Studio API endpoint from the Electron main process.
 *
 * @param {Object} options - Request configuration options.
 * @param {string} [options.baseUrl='http://localhost:1234'] - Base URL of the LM Studio server.
 * @param {string} [options.apiToken] - Optional API token. Sent in the Authorization header as a bearer token unless it already includes an auth scheme.
 * @param {string} apiUrlPath - API endpoint path to request, such as '/v1/models'.
 * @param {string} [dataKey='data'] - field of the response to resolve with (LM Studio's native API uses 'models').
 * @returns {Promise<Object>} Promise that resolves with the `dataKey` field of the parsed API response.
 * @throws {Error} If the server cannot be reached, the response status is not 2xx, or the response body cannot be parsed as JSON.
 */
function getAiApiFromMainProcess(options, apiUrlPath, dataKey = 'data') {
  const {
    baseUrl = 'http://localhost:1234',
    apiToken,
  } = options;

  return new Promise((resolve, reject) => {
    const baseUrl_ = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    const url = new URL(apiUrlPath, baseUrl_);
    console.log('getAiApiFromMainProcess - URL params', { apiUrlPath, baseUrl1: baseUrl_ });
    console.log('getAiApiFromMainProcess - request parameters', { url, options: redactOptions(options) });

    const requestOptions = {
      method: 'GET',
      hostname: url.hostname,
      port: url.port,
      path: `${url.pathname}${url.search}`,
      headers: {
        Accept: 'application/json',
        ...getAuthHeaders(apiToken),
      },
    };

    console.log('getAiApiFromMainProcess - requestOptions:', requestOptions);

    const transport = url.protocol === 'https:' ? https : http;

    const req = transport.request(requestOptions, response => {
      let responseText = '';

      response.setEncoding('utf8');

      response.on('data', chunk => {
        responseText += chunk;
      });

      response.on('end', () => {
        if (response.statusCode < 200 || response.statusCode >= 300) {
          const message1 = `getAiApiFromMainProcess - data request failed (${response.statusCode}): ${responseText}`;
          console.warn(message1 + ' responseText:', responseText);
          reject(new Error(message1));
          return;
        }

        try {
          const parsedResponse = JSON.parse(responseText);
          console.log('getAiApiFromMainProcess - response response:', parsedResponse);
          const responseData = parsedResponse && parsedResponse[dataKey];
          console.log('getAiApiFromMainProcess - responseData:', responseData);
          resolve(responseData);
        } catch (error) {
          const message = `Failed to parse LM Studio response: ${error.message}`;
          console.error(`getAiApiFromMainProcess - error: ${message}`, responseText);
          reject(new Error(message));
        }
      });
    });

    req.on('error', error => {
      const message = `Failed to reach LM Studio server at ${url.href}: ${error.message}`;
      console.warn(message);
      reject(new Error(message));
    });

    req.end();
  });
}

/**
 * Gets the model sizes from LM Studio's native REST API (`api/v1/models`, which has `size_bytes`; its `key` is
 * the model id used by the OpenAI-compatible API). Other servers don't have this API.
 *
 * @param {Object} options - same as getAvailableAiApiModelsFromMainProcess()
 * @returns {Promise<Object>} sizes in bytes by model id, empty if they aren't available
 */
async function getAiApiModelSizes(options) {
  try {
    const nativeModels = await getAiApiFromMainProcess(options, 'api/v1/models', 'models');
    const sizes = {};

    for (const model of Array.isArray(nativeModels) ? nativeModels : []) {
      if (model && model.key && typeof model.size_bytes === 'number') {
        sizes[model.key] = model.size_bytes;
      }
    }
    return sizes;
  } catch (e) {
    return {}; // not LM Studio (or an older version) - sizes are unknown
  }
}

/**
 * Gets the list of available models from an LM Studio server.
 *
 * @param {Object} [options={}] - Configuration options
 * @param {string} [options.baseUrl='http://localhost:1234'] - Base URL of the LM Studio server
 * @param {string} [options.apiToken] - API token sent as a bearer token in the Authorization header
 * @returns {Promise<Array>} List of available models. Each has `size` (bytes) when the server reports it (LM
 *   Studio's native API).
 * @throws {Error} If the request fails or the response shape is unexpected
 */
async function getAvailableAiApiModelsFromMainProcess(options = {}) {
  let apiUrlPath = 'v1/models?limit=500';
  // console.log('getAvailableAiApiModelsFromMainProcess - request model with options', redactOptions(options));
  const [models, sizes] = await Promise.all([
    getAiApiFromMainProcess(options, apiUrlPath),
    getAiApiModelSizes(options),
  ]);
  // console.log('getAvailableAiApiModelsFromMainProcess - models:', models);

  if (!Array.isArray(models)) {
    throw new Error('getAvailableAiApiModelsFromMainProcess - Unexpected LM Studio models response shape: expected data array', models);
  }

  for (const model of models) {
    if (model && model.size === undefined && sizes[model.id] !== undefined) {
      model.size = sizes[model.id];
    }
  }

  // console.log('getAvailableAiApiModelsFromMainProcess - SUCCESS:', models);
  return models;
}

/**
 * Returns the extra request body fields to merge into a chat completion request.
 *
 * @param {Object} [extraParams] - Extra request body fields from the caller
 * @returns {Object} The extra fields, or an empty object when extraParams is missing or not a plain object
 */
function getExtraParams(extraParams) {
  if (!extraParams || typeof extraParams !== 'object' || Array.isArray(extraParams)) {
    return {};
  }
  return extraParams;
}

/** roles a chat message may have in `options.messages` */
const CHAT_MESSAGE_ROLES = ['system', 'user', 'assistant'];

/**
 * Checks a list of chat messages and copies it: a non-empty array of
 * `{ role: 'system' | 'user' | 'assistant', content: string }` ending in a user message. Anything
 * else gives null, so the request is built from `systemPrompt` and `query` as before.
 *
 * @param {*} messages - the list to check
 * @returns {Array<{role: string, content: string}>|null} a copy holding only `role` and `content`
 */
function getValidChatMessages(messages) {
  if (!Array.isArray(messages) || !messages.length) {
    return null;
  }

  const valid = messages.every(message => CHAT_MESSAGE_ROLES.includes(message && message.role) &&
    typeof message.content === 'string');

  if (!valid || messages[messages.length - 1].role !== 'user') {
    return null;
  }
  return messages.map(({ role, content }) => ({ role, content }));
}

/**
 * Streams a chat completion request to an LM Studio server from the Electron main process.
 *
 * @param {Object} options - Request options
 * @param {string} options.baseUrl - Base URL of the LM Studio server, e.g. 'http://localhost:1234'
 * @param {string} options.model - Model identifier configured in LM Studio
 * @param {string} options.systemPrompt - System prompt
 * @param {string} options.query - User prompt
 * @param {number} options.temperature - Sampling temperature
 * @param {number} options.maxTokens - Maximum response tokens
 * @param {boolean} options.enableThinking - Whether to enable thinking mode
 * @param {string} [options.apiToken] - API token sent as a bearer token in the Authorization header
 * @param {Object} [options.extraParams] - Extra request body fields (e.g. seed, stop, top_p, response_format).
 *   They are applied after temperature, max_tokens and chat_template_kwargs, so they can override those;
 *   a key set to undefined is left out of the request. They cannot override model, stream or messages.
 * @param {Array<{role: string, content: string}>} [options.messages] - Chat messages to send in place
 *   of `systemPrompt` and `query`, e.g. worked examples as earlier user/assistant turns. Used only when
 *   valid (see getValidChatMessages); the caller adds any `/no_think` directive.
 * @param {number} [options.topLogprobs] - also ask for the token probabilities, with this many top tokens
 *   at each place (`logprobs`, `top_logprobs`); they are returned as `tokenLogprobs`
 * @param {string} [options.prefill] - the start of the answer, sent as a final assistant message for the
 *   model to continue (llama-server's reply repeats it, LM Studio's does not)
 * @returns {Promise<{replyText: string, reasoningText: string, actualModel: string, tokenLogprobs?: Array<Object>}>}
 */
function streamChatMessageFromMainProcess({
  baseUrl,
  model,
  systemPrompt,
  query,
  temperature,
  maxTokens,
  enableThinking,
  apiToken,
  extraParams,
  messages,
  topLogprobs,
  prefill,
}) {
  return new Promise((resolve, reject) => {
    let url = null;
    const baseUrl_ = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;

    try {
      // OpenAI-compatible endpoint. Keep systemPrompt identical across calls so the
      // server's prompt-prefix cache can reuse it.
      url = new URL('v1/chat/completions', baseUrl_);
      // console.log( 'streamChatMessageFromMainProcess - URL :', url.toString());
    } catch (e) {
      console.log( 'streamChatMessageFromMainProcess - URL error baseUrl:', baseUrl_, e);
      reject(e);
      return;
    }

    const body = {
      temperature,
      max_tokens: maxTokens,
      chat_template_kwargs: { enable_thinking: enableThinking },
      ...getExtraParams(extraParams),
      ...(topLogprobs > 0 && { logprobs: true, top_logprobs: topLogprobs }),
      // these are always set by this function and cannot be overridden
      model,
      stream: true,
      messages: [],
    };

    const validMessages = getValidChatMessages(messages);

    if (validMessages) {
      body.messages = validMessages;
    } else {
      if (systemPrompt) {
        body.messages.push({ role: 'system', content: systemPrompt });
      }

      body.messages.push({ role: 'user', content: query });
    }

    if (prefill && typeof prefill === 'string') {
      body.messages.push({ role: 'assistant', content: prefill });
    }

    const bodyStr = JSON.stringify(body);

    // console.log('streamChatMessageFromMainProcess - request bodyStr', bodyStr);

    const requestOptions = {
      method: 'POST',
      hostname: url.hostname,
      port: url.port,
      path: `${url.pathname}${url.search}`,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(bodyStr),
        ...getAuthHeaders(apiToken),
      },
    };

    const transport = url.protocol === 'https:' ? https : http;

    const req = transport.request(requestOptions, response => {
      let replyText = '';
      let reasoningText = '';
      let buffer = '';
      let actualModel = '';
      let errorText = '';
      const tokenLogprobs = [];
      const result = () => ({
        replyText, reasoningText, actualModel, tokenLogprobs: topLogprobs > 0 ? tokenLogprobs : undefined,
      });

      if (response.statusCode < 200 || response.statusCode >= 300) {
        response.setEncoding('utf8');

        response.on('data', chunk => {
          errorText += chunk;
        });

        response.on('end', () => {
          reject(new Error(`AI request failed (${response.statusCode}): ${errorText}`));
        });

        return;
      }

      response.setEncoding('utf8');

      response.on('data', chunk => {
        buffer += chunk;

        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        // console.log(`${lines.length} lines`);

        for (const line of lines) {
          const trimmed = line.trim();

          // console.log(trimmed);

          if (!trimmed || !trimmed.startsWith('data: ')) {
            continue;
          }

          const dataStr = trimmed.slice(6);

          if (dataStr === '[DONE]') {
            resolve(result());
            return;
          }

          try {
            const parsedChunk = JSON.parse(dataStr);
            actualModel = actualModel || (parsedChunk && parsedChunk.model) || '';

            const delta = parsedChunk
              && parsedChunk.choices
              && parsedChunk.choices[0]
              && parsedChunk.choices[0].delta;

            if (delta && delta.content) {
              replyText += delta.content;
              // console.log(`delta.content = ${delta.content}`, replyText);
            }

            const chunkLogprobs = parsedChunk && parsedChunk.choices && parsedChunk.choices[0] &&
              parsedChunk.choices[0].logprobs && parsedChunk.choices[0].logprobs.content;

            if (Array.isArray(chunkLogprobs)) {
              tokenLogprobs.push(...chunkLogprobs);
            }

            if (delta && delta.reasoning_content) {
              reasoningText += delta.reasoning_content;
              // console.log(`delta.reasoning_content = ${delta.reasoning_content}`, reasoningText);
            }

            if (delta && delta.reasoning) {
              reasoningText += delta.reasoning;
              // console.log(`delta.reasoning = ${delta.reasoning}`, reasoningText);
            }
          } catch (error) {
            // Ignore malformed SSE chunks.
          }
        }
      });

      response.on('end', () => {
        resolve(result());
      });
    });

    req.on('error', error => {
      reject(new Error(`Failed to reach LM Studio server at ${url.href}: ${error.message}`));
    });

    req.write(bodyStr);
    req.end();
  });
}

/**
 * Queries an LM Studio server from the Electron main process.
 *
 * @param {string} query - User query to send to the AI model
 * @param {Object} [options={}] - Configuration options
 * @param {string} [options.baseUrl='http://localhost:1234'] - Base URL of the LM Studio server
 * @param {string} [options.model='local-model'] - Model identifier configured in LM Studio
 * @param {number} [options.temperature=0.7] - Sampling temperature (0-2)
 * @param {number} [options.maxTokens=4096] - Maximum response tokens
 * @param {boolean} [options.enableThinking=false] - Whether to enable thinking mode
 * @param {string} [options.systemPrompt='You are a helpful assistant.'] - System prompt
 * @param {string} [options.apiToken] - API token sent as a bearer token in the Authorization header
 * @param {Object} [options.extraParams] - Extra request body fields, e.g. `{ seed: 42, stop: ['```'] }`.
 *   See streamChatMessageFromMainProcess for how they are merged.
 * @param {Array<{role: string, content: string}>} [options.messages] - Chat messages sent in place of
 *   `systemPrompt` and `query` when valid. Callers can tell this version supports them from
 *   `window.AiAPIs.features.messages` (electronite/preloadAiApi.js).
 * @param {number} [options.topLogprobs] - also return the token probabilities (`window.AiAPIs.features.logprobs`)
 * @param {string} [options.prefill] - the start of the answer for the model to continue
 *   (`window.AiAPIs.features.prefill`); the reply may or may not repeat it, depending on the server
 * @returns {Promise<Object>} The AI model's response text and, with `topLogprobs`, `tokenLogprobs`
 * @throws {Error} If the response is empty or the request fails
 */
async function queryAiApiFromMainProcess(query, options = {}) {
  const {
    baseUrl,
    model,
    temperature,
    maxTokens,
    enable_thinking,
    systemPrompt,
    apiToken,
    extraParams,
    messages,
    topLogprobs,
    prefill,
  } = options;

  // console.log('queryAiApiFromMainProcess - Query with options', query, options);
  const startTime = Date.now();

  const {
    replyText,
    reasoningText,
    actualModel,
    tokenLogprobs,
  } = await streamChatMessageFromMainProcess({
    baseUrl,
    model,
    systemPrompt,
    query,
    temperature,
    maxTokens,
    enableThinking: enable_thinking,
    apiToken,
    extraParams,
    messages,
    topLogprobs,
    prefill,
  });

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(2);
  // console.log(`Query finished using model "${actualModel || model}" took ${elapsed}s, reply`, replyText);
  // console.log(`queryAiApiFromMainProcess - finished using model "${actualModel || model}" took ${elapsed}s`);

  const replyText_ = replyText || reasoningText;

  if (!replyText_) {
    const message = 'Unexpected LM Studio response shape: received empty content';
    console.error(message);
    throw new Error(message);
  }

  return {
    actualModel,
    elapsed,
    reasoningText,
    replyText: replyText_,
    ...(tokenLogprobs && tokenLogprobs.length && { tokenLogprobs }),
  };
}

/**
 * POSTs JSON to a server from the Electron main process and reads the JSON answer.
 *
 * @param {string} baseUrl - server URL
 * @param {string} apiUrlPath - path, e.g. 'completion'
 * @param {Object} body - request body
 * @param {string} [apiToken] - API token sent as a bearer token
 * @returns {Promise<Object>}
 */
function postJsonFromMainProcess(baseUrl, apiUrlPath, body, apiToken) {
  return new Promise((resolve, reject) => {
    let url;

    try {
      url = new URL(apiUrlPath, baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`);
    } catch (e) {
      reject(e);
      return;
    }

    const bodyStr = JSON.stringify(body);
    const transport = url.protocol === 'https:' ? https : http;
    const req = transport.request({
      method: 'POST',
      hostname: url.hostname,
      port: url.port,
      path: `${url.pathname}${url.search}`,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(bodyStr),
        ...getAuthHeaders(apiToken),
      },
    }, response => {
      let data = '';
      response.setEncoding('utf8');
      response.on('data', chunk => {
        data += chunk;
      });
      response.on('end', () => {
        if (response.statusCode < 200 || response.statusCode >= 300) {
          reject(new Error(`AI request failed (${response.statusCode}): ${data}`));
          return;
        }

        try {
          resolve(JSON.parse(data));
        } catch (error) {
          reject(new Error(`Failed to parse AI server response: ${error.message}`));
        }
      });
    });

    req.on('error', error => {
      reject(new Error(`Failed to reach AI server at ${url.href}: ${error.message}`));
    });
    req.write(bodyStr);
    req.end();
  });
}

/**
 * Continues a chat after the given token ids, on a llama.cpp server (llama-server, such as the one bundled
 * with tC): `/apply-template` applies the model's chat template, and `/completion` takes the prompt followed
 * by token ids, so a token that is only part of a character can be forced. Used by the checking tools for
 * the AI's runner-up answer (`window.AiAPIs.completeTokens`, `features.tokenCompletion`). LM Studio has
 * neither endpoint.
 *
 * @param {Object} options
 * @param {string} options.baseUrl - server URL
 * @param {Array<{role: string, content: string}>} options.messages - the chat as first sent
 * @param {number[]} options.tokenIds - the answer's tokens to continue after
 * @param {string} [options.model] - model name (needed by llama-server in router mode)
 * @param {string} [options.apiToken] - API token sent as a bearer token
 * @param {boolean} [options.enable_thinking=false]
 * @param {number} [options.maxTokens=48]
 * @param {number} [options.temperature=0]
 * @returns {Promise<{bytes: number[], content: string}>} the UTF-8 bytes of the tokens generated after
 *   `tokenIds` (they may start or end inside a character), and the server's text for them
 */
async function completeTokensFromMainProcess(options = {}) {
  const {
    baseUrl, apiToken, model, messages, tokenIds, enable_thinking = false, maxTokens = 48, temperature = 0,
  } = options;
  const validMessages = getValidChatMessages(messages);

  if (!baseUrl || !validMessages || !Array.isArray(tokenIds) || !tokenIds.every(Number.isInteger)) {
    throw new Error('completeTokensFromMainProcess - needs baseUrl, valid messages and integer tokenIds');
  }

  const modelField = model ? { model } : {};
  const { prompt } = await postJsonFromMainProcess(baseUrl, 'apply-template', {
    ...modelField, messages: validMessages, chat_template_kwargs: { enable_thinking },
  }, apiToken);
  const completion = await postJsonFromMainProcess(baseUrl, 'completion', {
    ...modelField,
    prompt: [prompt, ...tokenIds],
    n_predict: maxTokens,
    temperature,
    n_probs: 1, // for each token's bytes
    cache_prompt: true,
  }, apiToken);
  const bytes = (completion.completion_probabilities || []).flatMap(token => token.bytes || []);
  return { bytes, content: completion.content || '' };
}

module.exports = {
  completeTokensFromMainProcess,
  getAiApiFromMainProcess,
  getAvailableAiApiModelsFromMainProcess,
  queryAiApiFromMainProcess,
};
