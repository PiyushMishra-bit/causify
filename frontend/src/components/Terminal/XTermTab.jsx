/* -------------------------------------------------------
 * XTermTab.jsx — Interactive Terminal Instance
 *
 * Renders an xterm.js terminal instance connected to:
 *   1. Real PTY session in Electron via IPC (desktop mode)
 *   2. Interactive Web Shell in browser with compiler execution,
 *      interactive STDIN support, command history, and ANSI colors.
 * ------------------------------------------------------- */

import React, { useEffect, useRef, useState } from 'react';
import { Terminal } from 'xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import useEditorStore, { parseExecutionGraph } from '../../store/useEditorStore';
import { executeCloudCode } from '../../services/cloudExecution';
import { executeCode } from '../../services/api';
import { PixelSprite, COIN_ROWS, COIN_PAL, MARIO_ROWS, MARIO_PAL } from '../common/pixelArt';
import 'xterm/css/xterm.css';

const TERM_THEME = {
  background: '#080808',
  foreground: '#E8E8E8',
  cursor: 'rgba(0,0,0,0)',
  cursorAccent: '#080808',
  selectionBackground: 'rgba(255, 255, 255, 0.22)',
  selectionForeground: '#FFFFFF',

  black: '#1C1C1C',
  red: '#FFFFFF',          // errors
  green: '#B0B0B0',        // success
  yellow: '#DEDEDE',       // warnings
  blue: '#8A8A8A',         // paths, info
  magenta: '#9E9E9E',
  cyan: '#C4C4C4',
  white: '#E8E8E8',

  brightBlack: '#7E7E7E',
  brightRed: '#FFFFFF',
  brightGreen: '#C8C8C8',
  brightYellow: '#F2F2F2',
  brightBlue: '#A6A6A6',
  brightMagenta: '#B8B8B8',
  brightCyan: '#DADADA',
  brightWhite: '#FFFFFF',
};

const TERM_OPTIONS = {
  theme: TERM_THEME,
  fontFamily: "'VT323', 'IBM Plex Mono', 'JetBrains Mono', monospace",
  fontSize: 17,
  fontWeight: '400',
  fontWeightBold: '600',
  lineHeight: 1.35,
  letterSpacing: 0.5,
  cursorBlink: false,
  cursorStyle: 'block',
  cursorWidth: 1,
  scrollback: 5000,
  allowProposedApi: true,
  allowTransparency: true,
  macOptionIsMeta: true,
  drawBoldTextInBrightColors: true,
};

const XTermTab = ({ ptyId: externalPtyId, onExit, cwd, isActive }) => {
  const containerRef = useRef(null);
  const rootRef = useRef(null);
  const termRef = useRef(null);
  const fitAddonRef = useRef(null);
  const ptyIdRef = useRef(externalPtyId || null);
  const cleanupFnsRef = useRef([]);
  const webShellRunnerRef = useRef(null);
  const webShellInputRef = useRef(null);

  const [isConnected, setIsConnected] = useState(false);
  const [isExited, setIsExited] = useState(false);
  const [dimensions, setDimensions] = useState(null);
  const [marioAt, setMarioAt] = useState(null);

  const pendingTerminalCommand = useEditorStore((s) => s.pendingTerminalCommand);
  const clearPendingTerminalCommand = useEditorStore((s) => s.clearPendingTerminalCommand);

  useEffect(() => {
    if (!containerRef.current) return;

    const api = window.electronAPI;
    const isElectron = Boolean(api && api.createPty);

    // Create xterm.js instance
    const term = new Terminal(TERM_OPTIONS);
    const fitAddon = new FitAddon();
    const webLinksAddon = new WebLinksAddon((event, uri) => {
      try {
        window.open(uri, '_blank', 'noopener,noreferrer');
      } catch (err) {
        console.error('[Terminal] Could not open link:', err.message);
      }
    });

    term.loadAddon(fitAddon);
    term.loadAddon(webLinksAddon);

    // Keyboard handlers (copy/paste & shortcuts)
    term.attachCustomKeyEventHandler((event) => {
      if (event.type !== 'keydown') return true;

      const key = event.key.toLowerCase();
      const isMac = navigator.platform.toUpperCase().includes('MAC');
      const cmd = isMac && event.metaKey;
      const ctrl = event.ctrlKey;
      if (!cmd && !ctrl) return true;

      const copy = () => {
        const selection = term.getSelection();
        if (!selection) return false;
        navigator.clipboard.writeText(selection)
          .catch((err) => console.error('[Terminal] Copy failed:', err.message));
        term.clearSelection();
        return true;
      };

      const paste = () => {
        navigator.clipboard.readText()
          .then((text) => {
            if (text) {
              if (ptyIdRef.current && api?.writePty) {
                api.writePty(ptyIdRef.current, text);
              } else if (webShellInputRef.current) {
                webShellInputRef.current(text);
              }
            }
          })
          .catch((err) => console.error('[Terminal] Paste failed:', err.message));
      };

      if (key === 'c') return !copy();

      if (key === 'v' && (cmd || ctrl)) {
        paste();
        return false;
      }

      return true;
    });

    term.open(containerRef.current);

    // Track cursor location for Mario overlay
    let cursorFrame = 0;
    const trackCursor = () => {
      if (cursorFrame) return;
      cursorFrame = requestAnimationFrame(() => {
        cursorFrame = 0;
        const root = rootRef.current;
        const cursorEl = containerRef.current?.querySelector('.xterm-cursor');
        if (!root || !cursorEl) { setMarioAt(null); return; }

        const cell = cursorEl.getBoundingClientRect();
        const box = root.getBoundingClientRect();
        if (cell.width === 0 || cell.height === 0) { setMarioAt(null); return; }

        const next = { left: cell.left - box.left, top: cell.top - box.top, height: cell.height };
        setMarioAt((prev) =>
          prev && prev.left === next.left && prev.top === next.top && prev.height === next.height
            ? prev
            : next
        );
      });
    };

    const renderDisposable = term.onRender(trackCursor);
    const cursorDisposable = term.onCursorMove(trackCursor);
    cleanupFnsRef.current.push(() => {
      if (cursorFrame) cancelAnimationFrame(cursorFrame);
      renderDisposable.dispose();
      cursorDisposable.dispose();
    });

    termRef.current = term;
    fitAddonRef.current = fitAddon;

    // ── Electron PTY Setup ──
    const initPty = async () => {
      try {
        const { cols, rows } = term;
        const result = await api.createPty({
          cwd: cwd || undefined,
          cols,
          rows,
        });

        const ptyId = result.ptyId;
        ptyIdRef.current = ptyId;
        setIsConnected(true);

        const unsubOutput = api.onPtyOutput(ptyId, (data) => {
          try {
            term.write(data);
          } catch {}
        });
        cleanupFnsRef.current.push(unsubOutput);

        const unsubExit = api.onPtyExit(ptyId, ({ exitCode }) => {
          setIsExited(true);
          setIsConnected(false);
          term.write(`\r\n\x1b[90m[Process exited with code ${exitCode}]\x1b[0m\r\n`);
          if (onExit) onExit(ptyId, exitCode);
        });
        cleanupFnsRef.current.push(unsubExit);

        const onDataDisposable = term.onData((data) => {
          api.writePty(ptyId, data);
        });
        cleanupFnsRef.current.push(() => onDataDisposable.dispose());
      } catch (err) {
        console.error('[XTermTab] Failed to create PTY:', err);
        term.write(`\x1b[31mFailed to start terminal: ${err.message}\x1b[0m\r\n`);
      }
    };

    // ── Web Shell Setup (Browser Mode) ──
    const initWebShell = () => {
      setIsConnected(true);
      setIsExited(false);

      const getFolderName = () => {
        const root = useEditorStore.getState().projectRootPath;
        if (!root) return 'workspace';
        return String(root).replace(/[\\/]+$/, '').split(/[\\/]/).pop() || 'workspace';
      };

      const getPrompt = () => `\x1b[1;32mcognify\x1b[0m:\x1b[1;34m~/${getFolderName()}\x1b[0m$ `;

      term.write('\x1b[1;37mCognify Interactive Terminal\x1b[0m \x1b[90m(Web Shell)\x1b[0m\r\n');
      term.write('Type \x1b[1;36mhelp\x1b[0m for commands or click \x1b[1;32mRUN\x1b[0m to execute code.\r\n\r\n');
      term.write(getPrompt());

      let lineBuffer = '';
      let cursorIdx = 0;
      const history = [];
      let historyIdx = -1;
      let waitingStdinResolver = null;
      let isRunningCommand = false;

      const finishCmd = () => {
        isRunningCommand = false;
        useEditorStore.getState().setIsRunning(false);
        term.write(getPrompt());
      };

      const handleKeyInput = async (data) => {
        // If an interactive program is waiting for STDIN:
        if (waitingStdinResolver) {
          if (data === '\r' || data === '\n') {
            term.write('\r\n');
            const resolved = lineBuffer;
            lineBuffer = '';
            cursorIdx = 0;
            const res = waitingStdinResolver;
            waitingStdinResolver = null;
            res(resolved);
            return;
          }

          if (data === '\x03') { // Ctrl+C
            term.write('^C\r\n');
            lineBuffer = '';
            cursorIdx = 0;
            const res = waitingStdinResolver;
            waitingStdinResolver = null;
            res(null);
            return;
          }

          if (data === '\x7f' || data === '\b') { // Backspace
            if (cursorIdx > 0) {
              const tail = lineBuffer.slice(cursorIdx);
              lineBuffer = lineBuffer.slice(0, cursorIdx - 1) + tail;
              cursorIdx--;
              term.write('\b');
              term.write(tail + ' ');
              term.write(`\x1b[${tail.length + 1}D`);
            }
            return;
          }

          if (data >= ' ' || data === '\t') {
            if (cursorIdx === lineBuffer.length) {
              lineBuffer += data;
              cursorIdx += data.length;
              term.write(data);
            } else {
              lineBuffer = lineBuffer.slice(0, cursorIdx) + data + lineBuffer.slice(cursorIdx);
              cursorIdx += data.length;
              const tail = lineBuffer.slice(cursorIdx - data.length);
              term.write(tail);
              term.write(`\x1b[${tail.length - data.length}D`);
            }
            return;
          }
          return;
        }

        // If busy running code and NOT waiting for stdin
        if (isRunningCommand) {
          if (data === '\x03') { // Ctrl+C
            term.write('^C\r\n');
            finishCmd();
          }
          return;
        }

        // Standard shell input
        if (data === '\r' || data === '\n') {
          term.write('\r\n');
          const command = lineBuffer.trim();
          lineBuffer = '';
          cursorIdx = 0;
          historyIdx = -1;

          if (command) {
            if (history[history.length - 1] !== command) {
              history.push(command);
            }
            await runWebCommand(command);
          } else {
            term.write(getPrompt());
          }
          return;
        }

        if (data === '\x7f' || data === '\b') { // Backspace
          if (cursorIdx > 0) {
            const tail = lineBuffer.slice(cursorIdx);
            lineBuffer = lineBuffer.slice(0, cursorIdx - 1) + tail;
            cursorIdx--;
            term.write('\b');
            term.write(tail + ' ');
            term.write(`\x1b[${tail.length + 1}D`);
          }
          return;
        }

        if (data === '\x1b[D') { // Left arrow
          if (cursorIdx > 0) {
            cursorIdx--;
            term.write('\x1b[D');
          }
          return;
        }

        if (data === '\x1b[C') { // Right arrow
          if (cursorIdx < lineBuffer.length) {
            cursorIdx++;
            term.write('\x1b[C');
          }
          return;
        }

        if (data === '\x1b[A') { // Up arrow (history)
          if (history.length > 0) {
            if (historyIdx === -1) {
              historyIdx = history.length - 1;
            } else if (historyIdx > 0) {
              historyIdx--;
            }
            const item = history[historyIdx];
            if (cursorIdx > 0) term.write(`\x1b[${cursorIdx}D`);
            term.write(' '.repeat(lineBuffer.length));
            if (lineBuffer.length > 0) term.write(`\x1b[${lineBuffer.length}D`);
            lineBuffer = item;
            cursorIdx = item.length;
            term.write(item);
          }
          return;
        }

        if (data === '\x1b[B') { // Down arrow (history)
          if (historyIdx !== -1) {
            if (historyIdx < history.length - 1) {
              historyIdx++;
              const item = history[historyIdx];
              if (cursorIdx > 0) term.write(`\x1b[${cursorIdx}D`);
              term.write(' '.repeat(lineBuffer.length));
              if (lineBuffer.length > 0) term.write(`\x1b[${lineBuffer.length}D`);
              lineBuffer = item;
              cursorIdx = item.length;
              term.write(item);
            } else {
              historyIdx = -1;
              if (cursorIdx > 0) term.write(`\x1b[${cursorIdx}D`);
              term.write(' '.repeat(lineBuffer.length));
              if (lineBuffer.length > 0) term.write(`\x1b[${lineBuffer.length}D`);
              lineBuffer = '';
              cursorIdx = 0;
            }
          }
          return;
        }

        if (data === '\x03') { // Ctrl+C
          term.write('^C\r\n');
          lineBuffer = '';
          cursorIdx = 0;
          historyIdx = -1;
          term.write(getPrompt());
          return;
        }

        if (data === '\x0c') { // Ctrl+L
          term.clear();
          term.write(getPrompt() + lineBuffer);
          if (cursorIdx < lineBuffer.length) {
            term.write(`\x1b[${lineBuffer.length - cursorIdx}D`);
          }
          return;
        }

        if (data === '\t') { // Tab
          const st = useEditorStore.getState();
          const files = Object.keys(st.files || {});
          const cmds = ['run', 'python', 'g++', 'gcc', 'javac', 'java', 'node', 'ls', 'dir', 'cat', 'clear', 'cls', 'pwd', 'help'];
          const candidates = [...new Set([...cmds, ...files])];
          const words = lineBuffer.split(/\s+/);
          const currentWord = words[words.length - 1] || '';
          if (currentWord) {
            const matches = candidates.filter(c => c.toLowerCase().startsWith(currentWord.toLowerCase()));
            if (matches.length === 1) {
              const completion = matches[0].slice(currentWord.length);
              lineBuffer += completion;
              cursorIdx += completion.length;
              term.write(completion);
            } else if (matches.length > 1) {
              term.write('\r\n' + matches.join('  ') + '\r\n');
              term.write(getPrompt() + lineBuffer);
            }
          }
          return;
        }

        // Printable / Pasted text
        if (!data.startsWith('\x1b') && data >= ' ') {
          if (cursorIdx === lineBuffer.length) {
            lineBuffer += data;
            cursorIdx += data.length;
            term.write(data);
          } else {
            lineBuffer = lineBuffer.slice(0, cursorIdx) + data + lineBuffer.slice(cursorIdx);
            cursorIdx += data.length;
            const tail = lineBuffer.slice(cursorIdx - data.length);
            term.write(tail);
            term.write(`\x1b[${tail.length - data.length}D`);
          }
        }
      };

      const dataDisposable = term.onData(handleKeyInput);
      cleanupFnsRef.current.push(() => dataDisposable.dispose());
      webShellInputRef.current = handleKeyInput;

      const runWebCommand = async (rawCmd) => {
        isRunningCommand = true;
        const currentStore = useEditorStore.getState();
        currentStore.setIsRunning(true);

        const clean = rawCmd.trim();
        const tokens = clean.split(/\s+/);
        const first = tokens[0].toLowerCase();
        const rest = tokens.slice(1).join(' ');

        if (first === 'help') {
          term.write('\r\n\x1b[1;37mCognify Web Terminal Commands:\x1b[0m\r\n');
          term.write('  \x1b[1;36mrun\x1b[0m                      Compile & run current editor file\r\n');
          term.write('  \x1b[1;36mpython\x1b[0m <file.py>         Execute Python script\r\n');
          term.write('  \x1b[1;36mg++\x1b[0m <file.cpp>            Compile & run C++ program\r\n');
          term.write('  \x1b[1;36mgcc\x1b[0m <file.c>              Compile & run C program\r\n');
          term.write('  \x1b[1;36mjava\x1b[0m <file.java>          Compile & run Java program\r\n');
          term.write('  \x1b[1;36mnode\x1b[0m <file.js>            Execute JavaScript file\r\n');
          term.write('  \x1b[1;36mls\x1b[0m | \x1b[1;36mdir\x1b[0m                 List files in workspace\r\n');
          term.write('  \x1b[1;36mcat\x1b[0m <file>                Print file content\r\n');
          term.write('  \x1b[1;36mclear\x1b[0m | \x1b[1;36mcls\x1b[0m              Clear terminal screen\r\n');
          term.write('  \x1b[1;36mpwd\x1b[0m                       Show workspace directory\r\n');
          term.write('  \x1b[1;36mecho\x1b[0m <text>               Echo arguments\r\n\r\n');
          finishCmd();
          return;
        }

        if (first === 'clear' || first === 'cls') {
          term.clear();
          finishCmd();
          return;
        }

        if (first === 'pwd') {
          term.write((currentStore.projectRootPath || '/workspace') + '\r\n');
          finishCmd();
          return;
        }

        if (first === 'ls' || first === 'dir') {
          const fileKeys = Object.keys(currentStore.files || {});
          if (fileKeys.length === 0) {
            term.write('\x1b[90m(workspace is empty)\x1b[0m\r\n');
          } else {
            fileKeys.forEach((f) => {
              term.write(`  \x1b[1;36m${f}\x1b[0m\r\n`);
            });
          }
          finishCmd();
          return;
        }

        if (first === 'cat' || first === 'type') {
          if (!rest) {
            term.write(`\x1b[31musage: ${first} <filename>\x1b[0m\r\n`);
          } else {
            const files = currentStore.files || {};
            let content = files[rest];
            if (content === undefined) {
              const matchedKey = Object.keys(files).find(
                (k) => k.endsWith(rest) || k.split(/[\\/]/).pop().toLowerCase() === rest.toLowerCase()
              );
              if (matchedKey) content = files[matchedKey];
            }
            if (content !== undefined) {
              term.write(content.replace(/\r?\n/g, '\r\n') + '\r\n');
            } else {
              term.write(`\x1b[31m${first}: ${rest}: No such file\x1b[0m\r\n`);
            }
          }
          finishCmd();
          return;
        }

        if (first === 'echo') {
          term.write(`${rest}\r\n`);
          finishCmd();
          return;
        }

        // Code execution parsing
        let targetFile = '';
        let targetLang = '';
        let targetCode = '';

        if (first.startsWith('python') || first === 'py') {
          targetLang = 'python';
          const match = clean.match(/(?:python3?|py)\s+(?:-u\s+)?([^\s&]+)/i);
          if (match) targetFile = match[1].replace(/["']/g, '');
        } else if (first === 'g++' || first === 'clang++') {
          targetLang = 'cpp';
          const match = clean.match(/(?:g\+\+|clang\+\+)\s+([^\s&]+)/i);
          if (match) targetFile = match[1].replace(/["']/g, '');
        } else if (first === 'gcc' || first === 'clang') {
          targetLang = 'c';
          const match = clean.match(/(?:gcc|clang)\s+([^\s&]+)/i);
          if (match) targetFile = match[1].replace(/["']/g, '');
        } else if (first === 'java' || first === 'javac') {
          targetLang = 'java';
          const match = clean.match(/(?:java|javac)\s+([^\s&]+)/i);
          if (match) targetFile = match[1].replace(/["']/g, '');
        } else if (first === 'node' || first === 'js' || first === 'ts-node') {
          targetLang = first === 'ts-node' ? 'typescript' : 'javascript';
          const match = clean.match(/(?:node|js|ts-node)\s+([^\s&]+)/i);
          if (match) targetFile = match[1].replace(/["']/g, '');
        } else if (first === 'run' || first.startsWith('./')) {
          targetFile = clean.replace(/^(run|\.\/)\s*/, '').replace(/["']/g, '').trim();
        } else {
          // Check if user entered a file name directly, e.g. "HCF.cpp" or "test.py"
          const allFiles = currentStore.files || {};
          const matched = Object.keys(allFiles).find(
            (k) => k.toLowerCase() === first || k.split(/[\\/]/).pop().toLowerCase() === first
          );
          if (matched) {
            targetFile = matched;
          } else {
            term.write(`\x1b[31mcognify: command not found: ${first}\x1b[0m\r\nType \x1b[1;36mhelp\x1b[0m for available commands.\r\n`);
            finishCmd();
            return;
          }
        }

        const files = currentStore.files || {};
        if (targetFile) {
          if (files[targetFile]) {
            targetCode = files[targetFile];
          } else {
            const matchKey = Object.keys(files).find(
              (k) => k.endsWith(targetFile) || k.split(/[\\/]/).pop().toLowerCase() === targetFile.toLowerCase()
            );
            if (matchKey) {
              targetCode = files[matchKey];
              targetFile = matchKey;
            }
          }
        }

        if (!targetCode) {
          targetCode = currentStore.code || '';
          targetFile = currentStore.activePath || '';
        }

        if (!targetLang && targetFile) {
          targetLang = currentStore.detectLanguage(targetFile);
        }
        if (!targetLang) {
          targetLang = currentStore.language || 'cpp';
        }

        if (!targetCode || !targetCode.trim()) {
          term.write('\x1b[33mNo code to execute. Open a file in the editor first.\x1b[0m\r\n');
          finishCmd();
          return;
        }

        // Check if program needs user input
        const inputPatterns = {
          cpp: /(std\s*::\s*)?cin\s*>>|scanf\s*\(|std\s*::\s*getline|getchar\s*\(/i,
          c: /scanf\s*\(|gets\s*\(|getchar\s*\(/i,
          python: /\binput\s*\(|sys\s*\.\s*stdin\s*\.\s*read/i,
          java: /Scanner\b|System\s*\.\s*in|BufferedReader\b|console\s*\(\s*\)\s*\.\s*readLine/i,
          javascript: /readline\b|prompt\s*\(|process\s*\.\s*stdin/i,
          typescript: /readline\b|prompt\s*\(|process\s*\.\s*stdin/i,
          csharp: /Console\s*\.\s*Read/i,
        };
        const langKey = targetLang.toLowerCase();
        const needsInput = inputPatterns[langKey] ? inputPatterns[langKey].test(targetCode) : false;

        let stdinValue = currentStore.stdinInput || '';

        if (needsInput && !stdinValue.trim()) {
          let promptMsg = '';
          if (langKey === 'cpp' || langKey === 'c') {
            const match = targetCode.match(/(?:cout\s*<<|printf\s*\()\s*["']([^"']+)["']/);
            if (match) promptMsg = match[1].replace(/\\n/g, '').trim();
          } else if (langKey === 'python') {
            const match = targetCode.match(/input\s*\(\s*["']([^"']+)["']/);
            if (match) promptMsg = match[1].trim();
          }

          if (promptMsg) {
            term.write(`\x1b[1;37m${promptMsg} \x1b[0m`);
          } else {
            term.write('\x1b[36m[Input required]\x1b[0m Enter input: ');
          }

          const inputFromUser = await new Promise((resolve) => {
            waitingStdinResolver = resolve;
          });

          if (inputFromUser === null) {
            term.write('\x1b[90m[Execution cancelled]\x1b[0m\r\n');
            finishCmd();
            return;
          }

          stdinValue = inputFromUser;
          useEditorStore.getState().setStdinInput(inputFromUser);
        }

        term.write('\x1b[90mCompiling & running...\x1b[0m\r\n');
        const startTime = performance.now();

        let result = null;
        try {
          if (currentStore.sessionId) {
            try {
              result = await executeCode(currentStore.sessionId, targetCode, targetLang);
            } catch {
              result = null;
            }
          }

          if (!result) {
            const cloudResult = await executeCloudCode(targetCode, targetLang, stdinValue);
            const parsedGraph = parseExecutionGraph(targetCode, targetLang);
            result = {
              output: cloudResult.output || '',
              error: cloudResult.error || '',
              rootCause: cloudResult.rootCause || null,
              causalityGraph: parsedGraph,
              executionTimeMs: cloudResult.executionTimeMs || Math.round(performance.now() - startTime),
            };
          }
        } catch (err) {
          result = {
            output: '',
            error: err.message || 'Execution error',
            rootCause: null,
            causalityGraph: parseExecutionGraph(targetCode, targetLang),
            executionTimeMs: Math.round(performance.now() - startTime),
          };
        }

        if (result.output) {
          term.write(result.output.replace(/\r?\n/g, '\r\n') + '\r\n');
        }

        if (result.error) {
          term.write(`\x1b[31m${result.error.replace(/\r?\n/g, '\r\n')}\x1b[0m\r\n`);
        }

        const elapsed = result.executionTimeMs || Math.round(performance.now() - startTime);
        if (result.error) {
          term.write(`\x1b[90m[Process exited with errors (${elapsed}ms)]\x1b[0m\r\n`);
        } else {
          term.write(`\x1b[90m[Process completed in ${elapsed}ms]\x1b[0m\r\n`);
        }

        useEditorStore.getState().handleExecutionResult(result);
        finishCmd();
      };

      webShellRunnerRef.current = (cmd) => {
        term.write(cmd + '\r\n');
        runWebCommand(cmd);
      };

      const initialPending = useEditorStore.getState().pendingTerminalCommand;
      if (initialPending) {
        clearPendingTerminalCommand();
        webShellRunnerRef.current(initialPending);
      }
    };

    // Fit before spawning/initializing shell
    requestAnimationFrame(() => {
      try { fitAddon.fit(); } catch {}
      if (isElectron) {
        initPty();
      } else {
        initWebShell();
      }
    });

    // ResizeObserver for auto-fit
    const resizeObserver = new ResizeObserver(() => {
      requestAnimationFrame(() => {
        if (!fitAddonRef.current) return;
        try {
          fitAddonRef.current.fit();
          const { cols, rows } = term;
          if (cols > 0 && rows > 0) {
            setDimensions((prev) =>
              prev && prev.cols === cols && prev.rows === rows ? prev : { cols, rows }
            );
          }
          if (ptyIdRef.current && cols > 0 && rows > 0 && api?.resizePty) {
            api.resizePty(ptyIdRef.current, cols, rows);
          }
        } catch {}
      });
    });
    resizeObserver.observe(containerRef.current);

    // Cleanup on unmount
    return () => {
      resizeObserver.disconnect();

      for (const fn of cleanupFnsRef.current) {
        try { fn(); } catch {}
      }
      cleanupFnsRef.current = [];

      if (ptyIdRef.current && api?.killPty) {
        api.killPty(ptyIdRef.current).catch(() => {});
      }

      try { term.dispose(); } catch {}
      termRef.current = null;
      fitAddonRef.current = null;
      webShellRunnerRef.current = null;
      webShellInputRef.current = null;
    };
  }, []); // Mount once

  // Trigger pending commands from the editor (runs only in the active tab)
  useEffect(() => {
    if (isConnected && isActive && pendingTerminalCommand) {
      if (ptyIdRef.current && window.electronAPI?.writePty) {
        const timer = setTimeout(() => {
          if (ptyIdRef.current) {
            window.electronAPI.writePty(ptyIdRef.current, pendingTerminalCommand + '\r');
            clearPendingTerminalCommand();
          }
        }, 200);
        return () => clearTimeout(timer);
      } else if (webShellRunnerRef.current) {
        const cmd = pendingTerminalCommand;
        clearPendingTerminalCommand();
        webShellRunnerRef.current(cmd);
      }
    }
  }, [isConnected, isActive, pendingTerminalCommand, clearPendingTerminalCommand]);

  const cwdLabel = cwd ? String(cwd).replace(/[\\/]+$/, '').split(/[\\/]/).pop() : '~';
  const gridLabel = dimensions ? `${dimensions.cols}×${dimensions.rows}` : '—';
  const alive = isConnected && !isExited;

  return (
    <div className="sigbay" ref={rootRef}>
      {/* Brick wall the output sits against */}
      <div className="sigbay-rail" />

      {/* xterm container */}
      <div ref={containerRef} className="sigbay-screen" />

      {/* Mario cursor overlay */}
      {marioAt && alive && (
        <div
          className="sigbay-mario"
          style={{ left: `${marioAt.left}px`, top: `${marioAt.top}px` }}
        >
          <PixelSprite
            rows={MARIO_ROWS}
            palette={MARIO_PAL}
            px={marioAt.height / MARIO_ROWS.length}
          />
        </div>
      )}

      {/* CRT scanlines overlay */}
      <div className="sigbay-scanlines" />

      {/* Level status HUD */}
      <div className="sigbay-status">
        <span>
          <span className="sigbay-status-key">WORLD</span>&nbsp;
          <span className="sigbay-status-path">{cwdLabel}</span>
        </span>
        <span><span className="sigbay-status-key">SIZE</span>&nbsp;{gridLabel}</span>
        <span className={`sigbay-live ${alive ? '' : 'is-down'}`}>
          <PixelSprite
            rows={COIN_ROWS}
            palette={COIN_PAL}
            px={1.6}
            style={{ transformOrigin: 'center' }}
            className="sigbay-coin"
          />
          {isExited ? 'GAME OVER' : isConnected ? 'RUNNING' : 'LOADING'}
        </span>
      </div>

      {/* Connection spinner */}
      {!isConnected && !isExited && (
        <div style={{
          position: 'absolute',
          top: '50%',
          left: '50%',
          transform: 'translate(-50%, -50%)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '8px',
          pointerEvents: 'none',
        }}>
          <div style={{
            width: '14px',
            height: '14px',
            border: '2px solid rgba(251, 208, 0, 0.18)',
            borderTopColor: '#FBD000',
            borderRadius: '50%',
            animation: 'spin 0.8s linear infinite',
          }} />
          <span style={{
            fontFamily: "'Silkscreen', 'IBM Plex Mono', monospace",
            fontSize: '0.5rem',
            color: '#FBD000',
            letterSpacing: '0.16em',
            textTransform: 'uppercase',
          }}>
            Loading World
          </span>
        </div>
      )}
    </div>
  );
};

export default XTermTab;