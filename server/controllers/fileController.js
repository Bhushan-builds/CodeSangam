import * as fileService from '../services/fileService.js';
import { closeFileConnections, flushFileDoc } from '../services/yjsService.js';
import { broadcastRoomEvent } from '../services/chatWsService.js';

export const fileController = {
  async list(req, res, next) {
    try {
      const files = await fileService.listRoomFiles(req.params.roomId);
      res.json({ files });
    } catch (err) {
      next(err);
    }
  },

  async create(req, res, next) {
    try {
      const file = await fileService.createRoomFile({
        roomId: req.params.roomId,
        rawName: req.body.name,
        isFolder: Boolean(req.body.isFolder)
      });
      broadcastRoomEvent(req.params.roomId, {
        type: 'files_updated',
        action: 'create',
        file
      });
      res.status(201).json({ file });
    } catch (err) {
      next(err);
    }
  },

  async rename(req, res, next) {
    try {
      // Save active Yjs state before renaming
      await flushFileDoc(req.params.roomId, req.params.fileId);
      const file = await fileService.renameRoomFile({
        roomId: req.params.roomId,
        fileId: req.params.fileId,
        rawName: req.body.name
      });
      broadcastRoomEvent(req.params.roomId, {
        type: 'files_updated',
        action: 'rename',
        file
      });
      res.json({ file });
    } catch (err) {
      next(err);
    }
  },

  async remove(req, res, next) {
    try {
      const result = await fileService.deleteRoomFile({
        roomId: req.params.roomId,
        fileId: req.params.fileId
      });
      for (const id of result.deletedIds) {
        closeFileConnections(req.params.roomId, id);
      }
      broadcastRoomEvent(req.params.roomId, {
        type: 'files_updated',
        action: 'delete',
        fileId: result.deletedId,
        deletedIds: result.deletedIds
      });
      res.json({ ok: true, deletedId: result.deletedId, deletedIds: result.deletedIds });
    } catch (err) {
      next(err);
    }
  },

  async save(req, res, next) {
    try {
      await flushFileDoc(req.params.roomId, req.params.fileId);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  }
};
