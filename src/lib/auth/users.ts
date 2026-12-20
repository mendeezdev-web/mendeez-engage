// Demo user store. Passwords are PBKDF2-SHA256 hashed (100k iterations); plaintext is never in code.
// Production auth should move to Supabase Auth (see backend/). This is a stand-in with the same role model.
import type { Role } from './roles'

export interface DemoUser { id: string; name: string; email: string; role: Role; salt: string; hash: string }

export const users: DemoUser[] = [
  { id: 'admin', name: 'Sameer', email: 'admin@mendeez.com', role: 'admin', salt: '1c92d6bf68724cc6e4fd0f0de555efa5', hash: '58513fa0adc581bd5c2e63aa67f17ed7781d0c9a51beed81e07e32ce5be0dd03' },
  { id: 'manager', name: 'Hira', email: 'manager@mendeez.com', role: 'manager', salt: '4a7911f8346e4b3821007383cd7c4410', hash: 'c1de63a0c628909191da65f4207a813d18a08fffa7a3c54715e2fb43155b1d02' },
  { id: 'executive', name: 'Ali', email: 'executive@mendeez.com', role: 'executive', salt: 'a74b797dfccc52df427ac40c224bf346', hash: 'ddb2055a8a8242248030497e280ec77ac027f21e344a234b36c190822f75a70a' },
  { id: 'support', name: 'Zainab', email: 'support@mendeez.com', role: 'support', salt: 'd228d76bea671ac61ab776c7cbd8c526', hash: 'afd99a919e37b1f7420be41805c73b716e0fd068fec569b8ebfa1a8ea7b230af' },
  { id: 'viewer', name: 'Guest Viewer', email: 'viewer@mendeez.com', role: 'viewer', salt: '71e2b2d9fb7867579fca90a4222093a7', hash: '0c7b7fd63150052e80b3f14361550162bebf69a3bad13ec287090db0bf86a2b6' },
]
