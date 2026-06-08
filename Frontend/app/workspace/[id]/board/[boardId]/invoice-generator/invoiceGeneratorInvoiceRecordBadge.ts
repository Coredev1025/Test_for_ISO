import type { ServiceRecord } from './invoiceGeneratorTypes';

export function serviceRecordShowsInvoicedChip(record: ServiceRecord) {
  const n = record?.invoiceNumber;
  return !!n && n !== '';
}
