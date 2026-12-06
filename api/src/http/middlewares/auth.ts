import { NextFunction, Request, Response } from 'express'
import jwt from 'jsonwebtoken'
import { settings } from '../../config/settings'
import { AppError } from '../../domain/errors'
import { CurrentUser, Role } from '../../domain/ticket'

declare module 'express-serve-static-core' {
  interface Request {
    user?: CurrentUser
  }
}

type TokenPayload = jwt.JwtPayload & { role: Role }

export function signToken(user: { id: string; role: string }) {
  return jwt.sign({ sub: user.id, role: user.role }, settings.JWT_SECRET, { expiresIn: '8h' })
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization
  if (!header || !header.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'unauthorized', message: 'Token ausente' })
  }
  try {
    const payload = jwt.verify(header.slice(7), settings.JWT_SECRET) as TokenPayload
    req.user = { id: payload.sub as string, role: payload.role }
    next()
  } catch {
    return res.status(401).json({ error: 'unauthorized', message: 'Token inválido' })
  }
}

// O usuário que o requireAuth pôs na requisição. Só é chamado depois dele.
export function currentUser(req: Request): CurrentUser {
  if (!req.user) throw new AppError(401, 'unauthorized', 'Token ausente')
  return req.user
}

export function requireRole(...roles: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    const user = req.user
    if (!user || !roles.includes(user.role)) {
      return res.status(403).json({ error: 'forbidden', message: 'Sem permissão' })
    }
    next()
  }
}
