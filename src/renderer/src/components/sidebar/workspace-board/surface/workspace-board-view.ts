export type WorkspaceBoardView = 'workspaces' | 'teamTasks'

export function isWorkspaceBoardView(value: string): value is WorkspaceBoardView {
  return value === 'workspaces' || value === 'teamTasks'
}
