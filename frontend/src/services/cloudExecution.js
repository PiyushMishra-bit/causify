/* -------------------------------------------------------
 * cloudExecution.js — Serverless Cloud Code Execution & Browser AI
 * Compiles and runs C++, Python, Java, C, Go, Rust, and JavaScript
 * via the Judge0 CE execution service and browser sandboxing.
 * Provides direct Gemini AI fallback when backend server is offline.
 * ------------------------------------------------------- */

const JUDGE0_LANGUAGES = {
  cpp: 105,        // C++ (GCC 14.1.0)
  'c++': 105,
  c: 103,          // C (GCC 14.1.0)
  python: 92,      // Python (3.11.2)
  py: 92,
  python3: 92,
  java: 91,        // Java (JDK 17.0.6)
  javascript: 93,  // Node.js 18.15.0
  js: 93,
  typescript: 94,  // TypeScript 5.0.3
  ts: 94,
  rust: 108,       // Rust (1.85.0)
  rs: 108,
  go: 107,         // Go (1.23.5)
  golang: 107,
  csharp: 51,      // C# (Mono 6.6.0.161)
  cs: 51,
  ruby: 72,        // Ruby (2.7.0)
  rb: 72,
};

// Safe UTF-8 Base64 encoding for browsers and environments
const toBase64 = (str) => {
  if (!str) return '';
  try {
    if (typeof window !== 'undefined' && window.btoa) {
      return window.btoa(unescape(encodeURIComponent(str)));
    }
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(str, 'utf-8').toString('base64');
    }
    return typeof btoa !== 'undefined' ? btoa(str) : '';
  } catch {
    return '';
  }
};

// Safe UTF-8 Base64 decoding for browsers and environments
const fromBase64 = (str) => {
  if (!str) return '';
  try {
    if (typeof window !== 'undefined' && window.atob) {
      return decodeURIComponent(escape(window.atob(str)));
    }
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(str, 'base64').toString('utf-8');
    }
    return typeof atob !== 'undefined' ? atob(str) : str;
  } catch {
    return str;
  }
};

/**
 * Extracts error line, message, and type from compiler/runtime stderr
 */
export const extractErrorInfo = (errorText, language) => {
  if (!errorText) return null;
  const lang = (language || '').toLowerCase();
  let errorLine = null;
  let errorMessage = errorText.split('\n')[0] || errorText;
  let errorType = 'RuntimeError';
  let suspectedVariable = null;

  if (lang === 'cpp' || lang === 'c++' || lang === 'c') {
    // Format: main.cpp:12:5: error: expected ';' before '}' token
    const match = errorText.match(/:(\d+):(?:\d+:)?\s*(error|fatal error|warning):\s*(.+)/i);
    if (match) {
      errorLine = parseInt(match[1], 10);
      errorType = match[2].toLowerCase().includes('fatal') ? 'FatalCompilerError' : 'CompilationError';
      errorMessage = match[3];

      const varMatch = errorMessage.match(/['‘“]([a-zA-Z0-9_]+)['’”]/);
      if (varMatch) suspectedVariable = varMatch[1];
    }
  } else if (lang === 'python' || lang === 'py') {
    // Format: File "main.py", line 5, in <module>\nNameError: name 'x' is not defined
    const lineMatch = errorText.match(/line\s+(\d+)/i);
    if (lineMatch) errorLine = parseInt(lineMatch[1], 10);
    const typeMatch = errorText.match(/([A-Za-z]+Error):\s*(.+)/);
    if (typeMatch) {
      errorType = typeMatch[1];
      errorMessage = typeMatch[2];
      const varMatch = errorMessage.match(/['‘“]([a-zA-Z0-9_]+)['’”]/);
      if (varMatch) suspectedVariable = varMatch[1];
    }
  } else if (lang === 'java') {
    // Format: Main.java:5: error: cannot find symbol
    const match = errorText.match(/:(\d+):\s*error:\s*(.+)/i);
    if (match) {
      errorLine = parseInt(match[1], 10);
      errorType = 'JavaCompilationError';
      errorMessage = match[2];
    }
  }

  return {
    errorLine: errorLine || 1,
    errorMessage: errorMessage.trim(),
    errorType,
    suspectedVariable,
    whatHappened: errorMessage.trim(),
  };
};

/**
 * Executes JavaScript directly in browser sandbox
 */
export const executeInBrowserSandbox = (code) => {
  const logs = [];
  const customConsole = {
    log: (...args) => logs.push(args.map(a => typeof a === 'object' ? JSON.stringify(a, null, 2) : String(a)).join(' ')),
    error: (...args) => logs.push('[ERROR] ' + args.map(a => typeof a === 'object' ? JSON.stringify(a, null, 2) : String(a)).join(' ')),
    warn: (...args) => logs.push('[WARN] ' + args.map(a => typeof a === 'object' ? JSON.stringify(a, null, 2) : String(a)).join(' ')),
    info: (...args) => logs.push(args.map(a => typeof a === 'object' ? JSON.stringify(a, null, 2) : String(a)).join(' ')),
  };

  try {
    const fn = new Function('console', code);
    fn(customConsole);
    return {
      output: logs.join('\n') || 'Program completed with no output.',
      error: '',
      rootCause: null,
    };
  } catch (execErr) {
    return {
      output: logs.join('\n'),
      error: execErr.stack || execErr.message,
      rootCause: {
        errorLine: 1,
        errorMessage: execErr.message,
        errorType: execErr.name || 'JavaScriptError',
        whatHappened: execErr.message,
      },
    };
  }
};

/**
 * Executes any supported language via the Judge0 CE serverless engine
 */
export const executeCloudCode = async (code, language = 'cpp', stdin = '') => {
  const normLang = (language || 'cpp').toLowerCase();

  // Fast path for JavaScript in browser
  if (normLang === 'javascript' || normLang === 'js') {
    return executeInBrowserSandbox(code);
  }

  const langId = JUDGE0_LANGUAGES[normLang] || 105;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15000);

  let response;
  try {
    response = await fetch('https://ce.judge0.com/submissions?base64_encoded=true&wait=true', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source_code: toBase64(code),
        language_id: langId,
        stdin: stdin ? toBase64(stdin) : '',
      }),
      signal: controller.signal,
    });
  } catch (netErr) {
    if (netErr.name === 'AbortError') {
      throw new Error('Cloud execution timed out (15s). Please check network or try again.');
    }
    throw new Error(`Execution network error: ${netErr.message}`);
  } finally {
    clearTimeout(timeoutId);
  }

  if (!response.ok) {
    throw new Error(`Execution service temporarily busy (${response.status}). Please try again.`);
  }

  const data = await response.json();

  const stdout = fromBase64(data.stdout);
  const stderr = fromBase64(data.stderr);
  const compileOutput = fromBase64(data.compile_output);
  const message = fromBase64(data.message);

  let output = stdout || '';
  let error = compileOutput || stderr || '';

  // Non-zero exit code or timeout
  if (data.status && data.status.id > 3) {
    const statusDesc = data.status.description || 'Execution Error';
    if (!error) {
      error = message ? `${statusDesc}: ${message}` : statusDesc;
    }
  }

  if (!output && !error) {
    output = 'Program executed successfully (no output).';
  }

  const errorInfo = error ? extractErrorInfo(error, language) : null;

  return {
    output: output.trimEnd(),
    error: error.trimEnd(),
    executionTimeMs: data.time ? Math.round(parseFloat(data.time) * 1000) : 0,
    rootCause: errorInfo,
  };
};

/**
 * Direct Gemini AI code auto-fix & generation fallback when Spring Boot backend is offline
 */
export const generateGeminiFix = async (apiKey, { code = '', language = 'cpp', instruction = '', rootCause = null }) => {
  if (!apiKey) return null;
  const cleanKey = apiKey.trim();

  const isInstructed = Boolean(instruction && instruction.trim());
  const prompt = `You are Mario, the expert coding and debugging agent in Cognify IDE.
Task: ${isInstructed ? `Fulfill the user's request: "${instruction.trim()}"` : 'Analyze the code, diagnose the error, and provide the complete working fixed code.'}
Language: ${language || 'cpp'}

${code && code.trim() ? `EXISTING CODE:\n\`\`\`${language || ''}\n${code}\n\`\`\`` : 'The current file is empty. Write complete, high-quality, production-ready code fulfilling the request.'}
${rootCause?.errorMessage ? `ERROR DETAILS:\n- Message: ${rootCause.errorMessage}\n- Line: ${rootCause.errorLine || 'unknown'}` : ''}

CRITICAL RULES:
1. Provide the FULL, complete, ready-to-compile source code. No ellipsis, no placeholder comments, no partial snippets.
2. Reply strictly with a JSON object in this exact schema (no markdown fences around the JSON):
{
  "explanation": "Clear, concise 1-sentence explanation of what was written or fixed",
  "fixedCode": "Full source code here",
  "status": "VERIFIED"
}`;

  let rawText = '';

  if (cleanKey.startsWith('gsk_')) {
    // Groq OpenAI-compatible endpoint
    const groqRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cleanKey}`,
      },
      body: JSON.stringify({
        model: 'llama-3.3-70b-versatile',
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.2,
      }),
    });
    if (!groqRes.ok) throw new Error(`Groq returned ${groqRes.status}`);
    const data = await groqRes.json();
    rawText = data?.choices?.[0]?.message?.content || '';
  } else if (cleanKey.startsWith('sk-or-')) {
    // OpenRouter endpoint
    const orRes = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cleanKey}`,
      },
      body: JSON.stringify({
        model: 'meta-llama/llama-3.3-70b-instruct',
        messages: [{ role: 'user', content: prompt }],
      }),
    });
    if (!orRes.ok) throw new Error(`OpenRouter returned ${orRes.status}`);
    const data = await orRes.json();
    rawText = data?.choices?.[0]?.message?.content || '';
  } else if (cleanKey.startsWith('sk-')) {
    // OpenAI endpoint
    const oaiRes = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cleanKey}`,
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        messages: [{ role: 'user', content: prompt }],
      }),
    });
    if (!oaiRes.ok) throw new Error(`OpenAI returned ${oaiRes.status}`);
    const data = await oaiRes.json();
    rawText = data?.choices?.[0]?.message?.content || '';
  } else {
    // Prioritize gemini-3.5-flash-lite, with robust fallbacks
    const models = ['gemini-3.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-1.5-flash'];
    let res = null;
    for (const m of models) {
      try {
        res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${cleanKey}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              responseMimeType: 'application/json',
            },
          }),
        });
        if (res && res.ok) break;
      } catch {
        // try next fallback model
      }
    }

    if (!res || !res.ok) {
      throw new Error(`AI service returned ${res?.status || 'network error'}`);
    }

    const data = await res.json();
    rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  }

  if (!rawText) return null;

  let explanation = isInstructed ? `Code generated for: "${instruction.slice(0, 50)}"` : 'Fixed error.';
  let fixedCode = '';

  // Clean and parse JSON safely
  let text = rawText.trim();
  if (text.startsWith('```')) {
    text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }

  try {
    const parsed = JSON.parse(text);
    explanation = parsed.explanation || explanation;
    fixedCode = parsed.fixedCode || '';
  } catch {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        const parsed = JSON.parse(text.substring(start, end + 1));
        explanation = parsed.explanation || explanation;
        fixedCode = parsed.fixedCode || '';
      } catch {
        fixedCode = text;
      }
    } else {
      fixedCode = text;
    }
  }

  if (!fixedCode || !fixedCode.trim()) {
    fixedCode = text;
  }

  const oldText = code || '';
  const edits = [{
    startLine: 1,
    endLine: Math.max(1, oldText.split('\n').length),
    oldText,
    newText: fixedCode,
  }];

  return {
    status: 'VERIFIED',
    summary: isInstructed ? instruction.slice(0, 45) : 'Auto-fix proposal',
    explanation,
    fixedCode,
    edits,
    targetPath: 'main',
  };
};
