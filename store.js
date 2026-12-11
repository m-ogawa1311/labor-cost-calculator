const fs = require("node:fs/promises");
const path = require("node:path");
const { emptyData, validateData } = require("./model");

function createStore(filePath, notify) {
  let queue = Promise.resolve();
  let revision = 0;
  function enqueue(action) {
    const result = queue.then(action);
    queue = result.then(() => undefined, () => undefined);
    return result;
  }
  async function readData() {
    let contents;
    try {
      contents = await fs.readFile(filePath, "utf8");
    } catch (error) {
      if (error.code === "ENOENT") return emptyData();
      throw error;
    }
    try {
      return validateData(JSON.parse(contents));
    } catch (error) {
      throw new Error(`保存データを読み込めません: ${error.message}`);
    }
  }
  async function saveData(data) {
    const temporary = `${filePath}.${process.pid}.tmp`;
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    try {
      await fs.writeFile(temporary, JSON.stringify(data, null, 2), "utf8");
      await fs.rename(temporary, filePath);
    } catch (error) {
      await fs.rm(temporary, { force: true });
      throw error;
    }
  }
  return {
    read: () => enqueue(async () => ({ data: await readData(), revision })),
    modify: (sender, action) => enqueue(async () => {
      const updated = action(await readData());
      await saveData(updated);
      const snapshot = { data: updated, revision: ++revision };
      notify(sender, snapshot);
      return snapshot;
    })
  };
}

module.exports = { createStore };
