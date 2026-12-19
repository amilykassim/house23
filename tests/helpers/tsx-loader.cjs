// ts-loader.cjs plus .tsx files (React components), for tests that render a
// component to HTML with react-dom/server. No browser, no new dependencies.
const fs = require("fs")
const ts = require("typescript")
const loader = require("./ts-loader.cjs")

require.extensions[".tsx"] = function (module, filename) {
    const source = fs.readFileSync(filename, "utf8")
    const { outputText } = ts.transpileModule(source, {
        compilerOptions: {
            module: ts.ModuleKind.CommonJS,
            target: ts.ScriptTarget.ES2022,
            esModuleInterop: true,
            jsx: ts.JsxEmit.ReactJSX,
        },
        fileName: filename,
    })
    module._compile(outputText, filename)
}

module.exports = loader
