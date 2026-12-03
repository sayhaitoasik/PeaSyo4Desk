const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const root = path.resolve(__dirname, "..");

const sourceDir = path.resolve(
  process.env.PEASYO_DS4_GYRO_NATIVE_DIR ||
  path.join(root, "native/peasyo-sdl-gyro/build/Release")
);

const targetDir = path.join(
  root,
  "node_modules/peasyo-sdl-lib/sdl.node-v0.11.13-win32-x64"
);

// DS4_GYRO_CI_REBUILD_V1
// A freshly compiled CI addon may have a different hash.
// Strict pinned verification remains the default.
const acceptFreshBuild =
  process.env.PEASYO_DS4_GYRO_FRESH_BUILD === "1";

const files = [
  {
    name: "sdl.node",
    sha256:
      "d49c0b4d9f83f25e6ddfbf5f5e397ac77224e8771500280a5bb2098d4dcf4a92"
  },
  {
    name: "SDL2.dll",
    sha256:
      "490fd069834f308c7ec168f0c29de8d20e1b4914e14de690414874a8697296fb"
  }
];

const hash = (file) =>
  crypto.createHash("sha256")
    .update(fs.readFileSync(file))
    .digest("hex");

function main() {
  console.log("DS4 gyro native installer");
  console.log("Source:", sourceDir);
  console.log("Target:", targetDir);

  if (!fs.existsSync(targetDir)) {
    throw new Error(
      "Target peasyo-sdl-lib directory not found. Install dependencies first."
    );
  }

  // Verify ALL source files before replacing anything.
  for (const file of files) {
    const source = path.join(sourceDir, file.name);

    if (!fs.existsSync(source)) {
      throw new Error("Missing custom binary: " + source);
    }

    const actual = hash(source);

    if (!acceptFreshBuild && actual !== file.sha256) {
      throw new Error(
        `SHA-256 mismatch for ${file.name}\n` +
        `Expected: ${file.sha256}\n` +
        `Actual:   ${actual}`
      );
    }

    console.log("Verified source:", file.name, actual);
  }

  for (const file of files) {
    const source = path.join(sourceDir, file.name);
    const target = path.join(targetDir, file.name);

    const expectedHash = acceptFreshBuild
      ? hash(source)
      : file.sha256;

    if (fs.existsSync(target) && hash(target) === expectedHash) {
      console.log("Already installed:", file.name);
      continue;
    }

    fs.copyFileSync(source, target);

    if (hash(target) !== expectedHash) {
      throw new Error("Installation verification failed: " + file.name);
    }

    console.log("Installed:", file.name);
  }

  console.log("SUCCESS: Custom DS4 gyro native binaries verified.");
}

try {
  main();
} catch (error) {
  console.error("ERROR:", error.message);
  process.exitCode = 1;
}
