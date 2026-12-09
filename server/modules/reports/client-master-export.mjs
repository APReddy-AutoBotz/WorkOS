import {z} from 'zod';
import {toCsv} from '../../../shared/csv-records.mjs';
import {normalizeClientDirectoryRow} from '../../../shared/client-directory-row.mjs';
import {brandedCsvFilename} from '../../../shared/report-filename.mjs';
import {readOrganizationReportBranding} from '../../organization-setup.mjs';
import {clientDirectoryQuery} from '../clients/client-directory.mjs';
import {scopedCsvExport} from './scoped-csv-export.mjs';

export const clientMasterExport = options => scopedCsvExport({
  ...options, commandSchema: z.object({}).strict(), label: 'Client Master',
}, async (client, req, _command, sourceDate) => {
  const {sql, params} = clientDirectoryQuery(req);
  const {rows} = await client.query(sql, params);
  const directory = rows.map(row => {
    const record = normalizeClientDirectoryRow(row);
    return {...record, countryDirectorIds: record.countryDirectorIds.join('|')};
  });
  const profile = await readOrganizationReportBranding(client, req.organizationScope.organizationId, sourceDate);
  return {
    formatVersion: 'workos.client-master/1',
    channel: 'Client Master',
    fileName: brandedCsvFilename('clients.csv', profile?.branding?.reportBrand),
    sourceDate,
    filters: {roster: 'scoped client directory'},
    recordCount: directory.length,
    csv: toCsv(directory),
  };
});
