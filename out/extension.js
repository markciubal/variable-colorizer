"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.activate = activate;
exports.deactivate = deactivate;
const vscode = __importStar(require("vscode"));
const KEYWORDS = new Set([
    "break", "case", "catch", "class", "const", "continue", "debugger", "default",
    "delete", "do", "else", "export", "extends", "finally", "for", "function",
    "if", "import", "in", "instanceof", "let", "new", "return", "super", "switch",
    "this", "throw", "try", "typeof", "var", "void", "while", "with", "yield",
    "await", "async", "enum", "implements", "interface", "package", "private",
    "protected", "public", "static", "get", "set",
    "true", "false", "null", "undefined"
]);
let enabled = true;
// We keep a dynamic set of decoration types (one per variable)
const decorationTypes = new Map();
function activate(context) {
    const cfg = vscode.workspace.getConfiguration("variableColorizerHsl");
    enabled = cfg.get("enabled", true);
    context.subscriptions.push(vscode.commands.registerCommand("variableColorizerHsl.refresh", () => {
        const editor = vscode.window.activeTextEditor;
        if (editor) {
            refreshEditor(editor);
        }
    }));
    context.subscriptions.push(vscode.commands.registerCommand("variableColorizerHsl.toggle", () => {
        enabled = !enabled;
        vscode.workspace.getConfiguration("variableColorizerHsl").update("enabled", enabled, true);
        const editor = vscode.window.activeTextEditor;
        if (editor) {
            if (!enabled) {
                clearDecorations(editor);
            }
            else {
                refreshEditor(editor);
            }
        }
    }));
    // Recompute on editor change / document edits (debounced)
    let timeout;
    const trigger = (editor) => {
        if (!enabled)
            return;
        if (!editor)
            editor = vscode.window.activeTextEditor;
        if (!editor)
            return;
        const languages = vscode.workspace.getConfiguration("variableColorizerHsl").get("languages", []);
        if (!languages.includes(editor.document.languageId))
            return;
        if (timeout)
            clearTimeout(timeout);
        timeout = setTimeout(() => refreshEditor(editor), 200);
    };
    context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor((e) => trigger(e)));
    context.subscriptions.push(vscode.workspace.onDidChangeTextDocument(() => trigger()));
    context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration("variableColorizerHsl")) {
            const c = vscode.workspace.getConfiguration("variableColorizerHsl");
            enabled = c.get("enabled", true);
            const editor = vscode.window.activeTextEditor;
            if (editor) {
                if (!enabled)
                    clearDecorations(editor);
                else
                    refreshEditor(editor);
            }
        }
    }));
    // Initial paint
    const editor = vscode.window.activeTextEditor;
    if (editor && enabled) {
        trigger(editor);
    }
}
function deactivate() {
    // Dispose all decoration types
    for (const dt of decorationTypes.values()) {
        dt.dispose();
    }
    decorationTypes.clear();
}
function clearDecorations(editor) {
    for (const dt of decorationTypes.values()) {
        editor.setDecorations(dt, []);
    }
}
function refreshEditor(editor) {
    const cfg = vscode.workspace.getConfiguration("variableColorizerHsl");
    const saturation = clamp(cfg.get("saturation", 75), 0, 100);
    const lightness = clamp(cfg.get("lightness", 55), 0, 100);
    const alpha = clamp(cfg.get("alpha", 1), 0, 1);
    const maxVars = clamp(cfg.get("maxVariables", 200), 10, 2000);
    const maxOcc = clamp(cfg.get("maxOccurrencesPerVariable", 2000), 50, 20000);
    const text = editor.document.getText();
    // Extract variable candidates
    const vars = extractVariables(text)
        .filter((v) => v.length > 1)
        .filter((v) => !KEYWORDS.has(v))
        .slice(0, maxVars);
    // Assign colors (opposites-first ordering)
    const colors = assignOppositeHues(vars, saturation, lightness, alpha);
    // Apply decorations
    applyDecorations(editor, colors, text, maxOcc);
}
/**
 * Heuristic variable extraction:
 * - const/let/var declarations: const foo =, let bar,
 * - function params: function x(a, b)
 * - arrow params: (a, b) => or a =>
 * - simple assignments: foo = ... (guards against property access)
 */
function extractVariables(text) {
    const out = new Set();
    // 1) const/let/var declarations
    // Captures: const a =, let a,, var a;
    // Also handles destructuring loosely by taking identifiers that appear after const/let/var
    const declRe = /\b(?:const|let|var)\s+([^;=\n]+)/g;
    for (const m of text.matchAll(declRe)) {
        const chunk = m[1] ?? "";
        for (const id of chunk.matchAll(/\b[A-Za-z_$][\w$]*\b/g)) {
            out.add(id[0]);
        }
    }
    // 2) function declarations/expressions params
    const fnRe = /\bfunction\b\s*[A-Za-z_$][\w$]*\s*\(([^)]*)\)/g;
    for (const m of text.matchAll(fnRe)) {
        const params = m[1] ?? "";
        for (const id of params.matchAll(/\b[A-Za-z_$][\w$]*\b/g)) {
            out.add(id[0]);
        }
    }
    // 3) arrow function params: (a, b) => or a =>
    const arrowRe = /\b(?:\(([^\)]*)\)|([A-Za-z_$][\w$]*))\s*=>/g;
    for (const m of text.matchAll(arrowRe)) {
        const params = (m[1] ?? m[2] ?? "").trim();
        for (const id of params.matchAll(/\b[A-Za-z_$][\w$]*\b/g)) {
            out.add(id[0]);
        }
    }
    // 4) simple assignments: foo = (avoid obj.foo = and foo() etc)
    // Negative lookbehind for '.' and word char to reduce properties/member access.
    const assignRe = /(?<![\w$.])([A-Za-z_$][\w$]*)\s*=\s*[^=]/g;
    for (const m of text.matchAll(assignRe)) {
        out.add(m[1]);
    }
    return Array.from(out).sort((a, b) => a.localeCompare(b));
}
/**
 * Opposites-first hue ordering:
 * For N variables, generate hues in this sequence:
 * 0, 180, 90, 270, 45, 225, 135, 315, ...
 * This spaces colors quickly and keeps "opposites" paired 180° apart early.
 */
function assignOppositeHues(vars, s, l, alpha) {
    const hues = generateOppositeHueSequence(vars.length);
    return vars.map((name, i) => {
        const hue = hues[i];
        const css = `hsl(${hue} ${s}% ${l}%)`;
        const cssSwatch = `hsla(${hue}, ${s}%, ${l}%, ${alpha})`;
        return { name, hue, css, cssSwatch };
    });
}
function generateOppositeHueSequence(n) {
    const seq = [];
    let k = 0;
    while (seq.length < n) {
        // Fractions: 0/1, 1/2, 1/4, 3/4, 1/8, 5/8, 3/8, 7/8, ...
        // Implement as: for level p, odd numerators over 2^p
        if (k === 0) {
            seq.push(0);
            k++;
            continue;
        }
        // p is the smallest power where we can add new points
        // We'll generate in levels: denominators 2,4,8,16...
        // At each level p, add odd numerators: 1,3,5,...(2^p-1)
        const p = Math.floor(Math.log2(k)) + 1;
        const denom = 1 << p;
        // Build this level’s list once
        // Example p=1 denom=2 -> [1]
        // p=2 denom=4 -> [1,3]
        // p=3 denom=8 -> [1,3,5,7]
        const level = [];
        for (let num = 1; num < denom; num += 2) {
            level.push(num);
        }
        // Append mapped to degrees
        for (const num of level) {
            const hue = Math.round((num / denom) * 360) % 360;
            seq.push(hue);
            if (seq.length >= n)
                break;
        }
        // Jump k to next level
        k = denom;
    }
    // Ensure “explicit opposites-first” start: [0,180,90,270,...]
    // The above already yields that ordering for early terms.
    return seq.slice(0, n);
}
function applyDecorations(editor, colors, text, maxOccurrencesPerVar) {
    // Build a list of matches for each variable as Ranges
    for (const vc of colors) {
        const ranges = [];
        // Word boundary match for identifier
        const re = new RegExp(`\\b${escapeRegExp(vc.name)}\\b`, "g");
        let m;
        let count = 0;
        while ((m = re.exec(text)) !== null) {
            if (count >= maxOccurrencesPerVar)
                break;
            const start = editor.document.positionAt(m.index);
            const end = editor.document.positionAt(m.index + vc.name.length);
            ranges.push({
                range: new vscode.Range(start, end),
                renderOptions: {
                    after: {
                        contentText: " ",
                        margin: "0 0 0 0.15em",
                        width: "0.85em",
                        height: "0.85em",
                        backgroundColor: vc.cssSwatch,
                        border: "1px solid rgba(0,0,0,0.25)",
                        borderRadius: "2px"
                    }
                }
            });
            count++;
        }
        const dt = getOrCreateDecorationType(vc.name, vc.css, vc.cssSwatch);
        editor.setDecorations(dt, ranges);
    }
    // Clear decorations for types that are no longer used
    const activeNames = new Set(colors.map((c) => c.name));
    for (const [name, dt] of decorationTypes.entries()) {
        if (!activeNames.has(name)) {
            editor.setDecorations(dt, []);
        }
    }
}
function getOrCreateDecorationType(name, textColor, swatchColor) {
    const existing = decorationTypes.get(name);
    if (existing)
        return existing;
    const dt = vscode.window.createTextEditorDecorationType({
        // This colors the identifier text itself
        color: textColor,
        // Slight emphasis but avoid breaking readability too much
        fontStyle: "normal"
    });
    decorationTypes.set(name, dt);
    return dt;
}
function escapeRegExp(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function clamp(v, min, max) {
    if (v < min)
        return min;
    if (v > max)
        return max;
    return v;
}
//# sourceMappingURL=extension.js.map