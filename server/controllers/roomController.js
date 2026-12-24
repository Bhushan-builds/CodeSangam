import * as roomService from '../services/roomService.js';
import { buildZipBuffer } from '../services/zipService.js';
import {
  disconnectUserFromRoom,
  disconnectAllFromRoom,
  flushRoomFiles,
  setRoomReadOnly
} from '../services/yjsService.js';
import { disconnectChatUserFromRoom } from '../services/chatWsService.js';

export const roomController = {
  async create(req, res, next) {
    try {
      const data = await roomService.createRoom({
        title: req.body.title,
        language: req.body.language,
        ownerId: req.user.id
      });
      res.status(201).json(data);
    } catch (err) {
      next(err);
    }
  },

  async list(req, res, next) {
    try {
      const rooms = await roomService.listUserRooms(req.user.id);
      res.json({ rooms });
    } catch (err) {
      next(err);
    }
  },

  async getOne(req, res, next) {
    try {
      const room = await roomService.getRoomDetails(req.params.roomId, req.roomRole);
      res.json({ room });
    } catch (err) {
      next(err);
    }
  },

  async join(req, res, next) {
    try {
      const room = await roomService.joinRoomByToken({
        inviteToken: req.body.inviteToken,
        userId: req.user.id
      });
      res.json({ room });
    } catch (err) {
      next(err);
    }
  },

  async removeMember(req, res, next) {
    try {
      const { inviteToken } = await roomService.removeMember({
        roomId: req.params.roomId,
        targetUserId: req.params.userId,
        requesterId: req.user.id
      });
      disconnectUserFromRoom(req.params.roomId, req.params.userId);
      disconnectChatUserFromRoom(req.params.roomId, req.params.userId);
      res.json({ ok: true, inviteToken });
    } catch (err) {
      next(err);
    }
  },

  async resetInvite(req, res, next) {
    try {
      const data = await roomService.resetInviteToken(req.params.roomId);
      res.json(data);
    } catch (err) {
      next(err);
    }
  },

  async complete(req, res, next) {
    try {
      await flushRoomFiles(req.params.roomId);
      const room = await roomService.setRoomStatus({
        roomId: req.params.roomId,
        status: 'completed'
      });
      setRoomReadOnly(req.params.roomId, true);
      res.json({ room });
    } catch (err) {
      next(err);
    }
  },

  async reopen(req, res, next) {
    try {
      const room = await roomService.setRoomStatus({
        roomId: req.params.roomId,
        status: 'active'
      });
      setRoomReadOnly(req.params.roomId, false);
      res.json({ room });
    } catch (err) {
      next(err);
    }
  },

  async leave(req, res, next) {
    try {
      await roomService.leaveRoom({
        roomId: req.params.roomId,
        userId: req.user.id
      });
      disconnectUserFromRoom(req.params.roomId, req.user.id);
      disconnectChatUserFromRoom(req.params.roomId, req.user.id);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  },

  async remove(req, res, next) {
    try {
      disconnectAllFromRoom(req.params.roomId, 4006, 'Room deleted');
      await roomService.deleteRoom({
        roomId: req.params.roomId,
        requesterId: req.user.id,
        confirmTitle: req.body?.confirmTitle
      });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  },

  async exportZip(req, res, next) {
    try {
      await flushRoomFiles(req.params.roomId);
      const { title, files } = await roomService.exportRoomFiles(req.params.roomId);
      const zipBuf = buildZipBuffer(
        files.map((f) => ({
          name: f.name,
          content: f.plain_text || '',
          isFolder: Boolean(f.is_folder)
        }))
      );
      const safeFilename = (title || 'room').replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-|-$/g, '') || 'room';
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}.zip"`);
      res.setHeader('Content-Length', String(zipBuf.length));
      res.send(zipBuf);
    } catch (err) {
      next(err);
    }
  }
};
