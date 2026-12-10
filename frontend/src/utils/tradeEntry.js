import { ACCOUNTS } from '../constants.js'
import { taipeiDate } from './dates.js'

// A batch keeps its trading context; transaction-specific amounts and notes reset.
export function createTradeDraft(context = {}, operationId = crypto.randomUUID()) {
  return {
    account: context.account || ACCOUNTS[0],
    date: context.date || taipeiDate(),
    side: context.side || 'buy',
    ticker: '', qty: '', price: '', fee: '', note: '', operation_id: operationId,
  }
}

export function tradeDraftAfterSave(current, submitted, operationId) {
  // The user may already be entering the next trade while the request finishes.
  if (current.operation_id !== submitted.operation_id) return current
  return createTradeDraft(current, operationId)
}
