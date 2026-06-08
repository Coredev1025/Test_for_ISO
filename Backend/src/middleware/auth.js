import jwt from 'jsonwebtoken';
import { warn, info } from '../utils/logger.js';
import dotenv from 'dotenv';

dotenv.config();

function findWorkspaceInJwt(user, workspaceId) {
  if (!user.workspace || !Array.isArray(user.workspace)) return undefined;
  return user.workspace.find((w) => (w.id || w) == workspaceId);
}

function workspaceAllowsPortalUser(workspaceObj) {
  return (
    workspaceObj &&
    (workspaceObj.user_role === 'owner' || workspaceObj.user_role === 'admin')
  );
}

function userBoardIdsInclude(workspaceObj, boardId) {
  const boards = typeof workspaceObj === 'object' && workspaceObj.board ? workspaceObj.board : [];
  return boards.some((b) => (b.id || b) == boardId);
}

/** @returns {{ message: string, error_type: string }|null} */
function getIsoplusPortalAccessDenial(user, workspaceId, boardId, req) {
  if (!workspaceId) return null;

  const workspaceObj = findWorkspaceInJwt(user, workspaceId);
  if (!workspaceAllowsPortalUser(workspaceObj)) {
    warn(
      'Authentication-Service',
      'This User does not have permission to access Workspace.',
      {
        error: 'This User does not have permission to access Workspace.',
        userId: user.userId,
        role: user.role,
        workspaceId,
      },
      req,
    );
    return { message: 'This User does not have permission to access Workspace.', error_type: 'workspace' };
  }

  if (!boardId) return null;

  if (!userBoardIdsInclude(workspaceObj, boardId)) {
    warn(
      'Authentication-Service',
      'This User does not have permission to access Board.',
      {
        error: 'This User does not have permission to access Board.',
        userId: user.userId,
        role: user.role,
        workspaceId,
        boardId,
      },
      req,
    );
    return { message: 'This User does not have permission to access Board.', error_type: 'board' };
  }

  return null;
}

export const validateApiKey = (req, res, next) => {
  const authHeader = req.headers.authorization;
  
  if (!authHeader) {
    warn('Authentication-Service', 'No authorization header provided', {
      error: 'No authorization header provided',
    }, req);
    return res.status(401).json({ message: 'Authorization header required' });
  }


  if (!process.env.Admin_API_Key) {
    warn('Authentication-Service', 'Admin_API_Key not configured', {
      error: 'Admin_API_Key environment variable not set',
    }, req);
    return res.status(500).json({ message: 'Server configuration error' });
  }

  if (authHeader !== process.env.Admin_API_Key) {
    warn('Authentication-Service', 'Invalid API key provided', {
      error: 'Invalid API key',
      providedKey: authHeader.substring(0, 8) + '...', // Log only first 8 characters for security
    }, req);
    return res.status(401).json({ message: 'Invalid API key' });
  }

  info('Authentication-Service', 'API key validation successful', {}, req ?? null);
  next();
};

export const authenticateToken = (req, res, next) => {
  const token = req.session.token;
  const workspaceId = req.body.workspaceId || req.params.workspaceId || req.query.workspaceId || undefined;
  const boardId = req.body.boardId || req.params.boardId || req.query.boardId || undefined;

  if (!token) {
    warn('Authentication-Service', 'No token provided', {
      error: 'No token provided',
    }, req);
    return res.status(401).json({ message: 'Authentication required' });
  }

  if (!process.env.JWT_SECRET) {
    warn('Authentication-Service', 'JWT_SECRET not configured', {
      error: 'JWT_SECRET environment variable not set',
    }, req);
    return res.status(500).json({ message: 'Server configuration error' });
  }

  try {
    const user = jwt.verify(token, process.env.JWT_SECRET);

    if (user.role === 'support_admin' || user.role === 'owner') {
      req.session.Authorization = `Bearer ${process.env.PERSONAL_ACCESS_TOKEN}`;
    } else if (user.role === 'isoplus_user') {
      const denial = getIsoplusPortalAccessDenial(user, workspaceId, boardId, req);
      if (denial) {
        return res.status(403).json(denial);
      }
    }

    req.user = user;
    req.headers['X-API-Version'] = '2025-02-26.morava';
    next();
  } catch (err) {
    warn('Authentication-Service', 'Invalid or expired token', {
      error: 'Invalid or expired token',
    }, req);
    return res.status(403).json({ message: 'Invalid or expired token' });
  }
};

export const requirePortalOwnerOrSupport = (req, res, next) => {
  const role = req.user?.role;
  if (role !== 'owner' && role !== 'support_admin') {
    warn('Authentication-Service', 'Owner or Support Admin required for this route', {
      role,
      userId: req.user?.userId,
    }, req);
    return res.status(403).json({
      message: 'Access denied. Owner or Support Admin permission is required.',
    });
  }
  next();
};