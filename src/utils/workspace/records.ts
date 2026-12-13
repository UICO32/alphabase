// 读取和修复共用最低结构要求。未知版本保留原件，不能按空画板回写。
export function isWorkspaceRecord(directory: string, name: string, value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const data = value as Record<string, unknown>
  switch (directory) {
    case 'metadata':
      return data.version === 1 && Number.isSafeInteger(data.cardCount) && Number.isSafeInteger(data.boardCount)
    case 'cards':
      return typeof data.id === 'string' && data.id.length > 0 && name === data.id + '.json'
        && typeof data.content === 'string'
    case 'boards':
      if (name === '_manifest.json') {
        return Array.isArray(data.boards) && data.boards.every(board =>
          typeof board?.id === 'string' && board.id.length && !/[\\/]/.test(board.id) && !board.id.includes('..'))
      }
      return data.version === 2 && Array.isArray(data.nodes) && Array.isArray(data.edges)
    case 'projects':
      return data.version === 1 && name === data.boardId + '.json'
    case 'trash':
      return typeof data.cardId === 'string' && name === data.cardId + '.trash.json'
    default:
      return false
  }
}
