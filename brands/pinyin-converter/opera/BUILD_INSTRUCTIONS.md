Environment: macOS 15.5 (Darwin 24.5.0), Node.js 24.8.0, the `zip` command line tool. No npm packages are needed (no npm install, no yarn, no grunt).

1. Download and unpack the source archive (the link is in "Extension source code URL"); it contains the folder pinyin-converter-source.
2. cd pinyin-converter-source
3. STORES=opera node scripts/build-stores.mjs
4. The package is zips/stores-2.3.0/PinyinConverter_opera_2.3.0.zip (the unpacked files are in the folder PinyinConverter_opera_2.3.0). They are the same files as the uploaded package.

The extension itself (folder extension/) is plain JavaScript, HTML and CSS: no bundler, no transpiler, no minifier. The script copies it, writes the _locales folders from brands/stores-v2/opera/*.txt, adds the Opera changes (dock.js, a sidebar_action entry in manifest.json, the PDF character maps stored as base64 text) and zips the result. Third-party code is included unmodified as the vendors' own builds: pinyin-pro, PDF.js 4.10.38, ONNX Runtime Web, Bergamot translator and sherpa-onnx (WebAssembly). README_BUILD.md in the archive lists the generated files and their generators.
