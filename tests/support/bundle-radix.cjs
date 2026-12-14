const path=require("node:path");
const modules=path.resolve(__dirname,"../../.tools/radix-test/node_modules");
require(path.join(modules,"esbuild")).buildSync({
  entryPoints:[path.join(__dirname,"radix.jsx")],
  outfile:path.join(modules,"../fixture.js"),
  nodePaths:[modules],platform:"browser",bundle:true,minify:true,
  define:{"process.env.NODE_ENV":JSON.stringify("production")}
});
