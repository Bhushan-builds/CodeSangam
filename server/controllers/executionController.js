import { executeInSandbox } from '../services/executionService.js';
import { getRoomProjectFiles } from '../services/fileService.js';
import { flushFileDoc } from '../services/yjsService.js';

export function createExecutionController(config) {
  return {
    async run(req, res, next) {
      try {
        if (req.body.fileId) {
          await flushFileDoc(req.params.roomId, req.body.fileId);
        }
        const projectFiles = await getRoomProjectFiles(req.params.roomId);
        const result = await executeInSandbox(config, {
          language: req.body.language,
          code: req.body.code,
          stdin: req.body.stdin,
          projectFiles,
          entryFileId: req.body.fileId || null
        });
        res.json({ result });
      } catch (err) {
        next(err);
      }
    }
  };
}
