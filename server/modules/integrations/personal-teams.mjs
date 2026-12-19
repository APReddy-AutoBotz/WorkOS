import {startPeriodicWorker} from '../../runtime-lifecycle.mjs';
import {createTeamsConnector,teamsSettings} from './teams-connector.mjs';
import {readPreview,receivePersonalMessage,runDailyChecks} from './personal-teams-service.mjs';

export function mountPersonalTeams(app,deps,env=process.env) {
  const settings = teamsSettings(env);
  if (!settings) {
    app.post('/api/integrations/teams/messages',(_req,res)=>res.sendStatus(404));
    return {start:()=>()=>{},checks:async()=>[]};
  }
  const {pool,requireAuth,requireDatabase} = deps;
  const options = {...deps,settings,connector:deps.connector ?? createTeamsConnector(settings)};
  app.post('/api/integrations/teams/messages',requireDatabase,async (req,res) => {
    res.set('Cache-Control','no-store');
    try {
      const message = await options.connector.authenticate(req.get('authorization'),req.body);
      if (message) await receivePersonalMessage(options,message,req.operationId);
      res.sendStatus(200);
    } catch (error) {
      const status = [403,429].includes(error?.statusCode) ? error.statusCode : 503;
      if (status === 503) console.error(JSON.stringify({event:'personal-teams-unavailable',operationId:req.operationId}));
      res.sendStatus(status);
    }
  });
  app.get('/api/v1/my-teams-preview/:id',requireDatabase,requireAuth,async (req,res) => {
    res.set('Cache-Control','no-store');
    try {
      if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(req.params.id))
        return res.status(400).json({error:'Invalid preview.'});
      res.json(await readPreview(options,req,req.params.id));
    } catch (error) {
      res.status(error.statusCode === 403 ? 403 : 503).json({error:'Preview unavailable. Open the current week and enter work manually.'});
    }
  });
  return {
    start(server) {
      if (!pool) return () => {};
      const stop = startPeriodicWorker(async () => {
        try {
          await pool.query('delete from personal_teams_previews where expires_at <= now()');
          await runDailyChecks(options);
        } catch { console.error('Personal Teams maintenance unavailable.'); }
      },60000);
      server.once('close',stop);
      return stop;
    },
    async checks(scope) {
      const {rows:[{failures}]} = await pool.query(`select count(*)::int failures from personal_teams_receipts
        where organization_id=$1 and legal_entity_id=$2 and created_at >= now()-interval '24 hours'
          and (state in ('Rejected','Unconfirmed') or (state='Reserved' and created_at<now()-interval '2 minutes'))`,
        [scope.organizationId,scope.legalEntityId]);
      return [
        {area:'Teams',key:'WORKOS_TEAMS_CHAT',label:'Personal bot credentials configured',configured:true},
        {area:'Teams',key:'PERSONAL_TEAMS_DELIVERY',label:'Personal bot delivery issues in 24 hours · '+failures,configured:failures===0},
      ];
    },
  };
}
