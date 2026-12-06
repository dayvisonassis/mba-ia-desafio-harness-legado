import { Role } from './ticket'

export interface UserAccount {
  id: string
  name: string
  email: string
  passwordHash: string
  role: Role
  createdAt: Date
}
