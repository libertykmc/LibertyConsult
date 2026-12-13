import { createContext, useContext } from 'react'
import type { Client, Employee, Matter, Snapshot, Task, MatterStatus, TaskStatus } from './api'

export type Page =
  | {
      name: 'dashboard' | 'clients' | 'matters' | 'tasks' | 'employees' | 'profile'
    }
  | { name: 'client' | 'matter' | 'task' | 'employee'; id: string }
export type Editor =
  | { kind: 'client'; value?: Client }
  | {
      kind: 'matter'
      value?: Matter
      clientId?: string
    }
  | { kind: 'task'; value?: Task; matterId?: string; clientId?: string }
  | {
      kind: 'employee'
      value?: Employee
    }
  | { kind: 'deactivate'; value: Employee }
  | {
      kind: 'matterStatus'
      value: Matter
      status: MatterStatus
    }
  | { kind: 'taskStatus'; value: Task; status: TaskStatus }
export type AiSummary = { summary: string; generated_at: string }
export interface CrmContext {
  summaries: Record<string, AiSummary>
  saveSummary: (id: string, value: AiSummary) => void
  user: Employee
  data: Snapshot
  busy: boolean
  navigate: (page: Page) => void
  edit: (editor: Editor) => void
  refresh: () => Promise<void>
  mutate: <T>(action: () => Promise<T>, after?: (value: T) => void) => Promise<boolean>
  employee: (id: string) => string
  client: (id: string) => string
  manage: (matter: Matter) => boolean
}
export const Context = createContext<CrmContext | null>(null)
export function useCrm() {
  const ctx = useContext(Context)
  if (!ctx) throw new Error('CRM context missing')
  return ctx
}
