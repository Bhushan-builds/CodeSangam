import { analyzeCodeWithAi } from '../services/aiService.js';

export function createAiController(config, options = {}) {
  return {
    async assist(req, res, next) {
      try {
        const result = await analyzeCodeWithAi(
          config,
          {
            userId: req.user.id,
            action: req.body.action,
            language: req.body.language,
            code: req.body.code,
            errorText: req.body.errorText
          },
          options
        );
        res.json({ result });
      } catch (err) {
        next(err);
      }
    }
  };
}
