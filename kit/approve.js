#!/usr/bin/env node
/**
 * approve.js — registra (o revoca) una aprobación humana del kit.
 *
 * Uso:
 *   node kit/approve.js --project projects/mi-video --stage contact --note "ok dirección"
 *   node kit/approve.js --project projects/mi-video --stage draft
 *   node kit/approve.js --project projects/mi-video --stage draft --check
 *   node kit/approve.js --project projects/mi-video --stage draft --revoke
 *
 * Este comando NO decide nada por su cuenta: sólo debe ejecutarse DESPUÉS de
 * que el usuario aprobó explícitamente el artefacto mostrado. El agente no
 * puede encadenarlo automáticamente dentro de un flujo de producción.
 *
 * --check no escribe: informa si la aprobación existe y sigue vigente.
 * --revoke elimina la aprobación de la etapa (para invalidar a mano cuando el
 * usuario pidió cambios).
 *
 * No existe --force: ningún flag permite saltear los gates.
 */
const { arg, flag, loadProject } = require('./project');
const approval = require('./approval');

const project = loadProject();
const stage = arg('stage', null);
const note = arg('note', null);
const check = flag('check', false);
const revoke = flag('revoke', false);
const framesDir = arg('frames', null);

if (stage !== approval.CONTACT && stage !== approval.DRAFT) {
  console.error('Uso: node kit/approve.js --project projects/<slug> --stage contact|draft [--check] [--revoke] [--note "..."]');
  process.exit(1);
}

function printApproved(record) {
  console.log(`Aprobado: ${record.stage} · ${record.approved_at}`);
  const artifact = record.artifact || record.reviewed_artifact;
  const artifactPath = artifact && (artifact.path || artifact.rel);
  if (artifactPath) console.log(`  artefacto: ${artifactPath}`);
  if (artifact && artifact.sha1) console.log(`  sha1: ${artifact.sha1}`);
  if (record.content_hash) console.log(`  content_hash: ${record.content_hash}`);
  console.log(`  registro: ${approval.projectRel(project, approval.approvalPath(project))}`);
}

if (revoke) {
  const removed = approval.revokeApproval(project, stage);
  if (!removed) {
    console.error(`No había aprobación de ${stage} para revocar.`);
    process.exit(1);
  }
  console.log(`Aprobación de ${stage} revocada. La etapa vuelve a estar bloqueada hasta una nueva aprobación explícita.`);
  process.exit(0);
}

if (check) {
  const result = approval.checkStage(project, stage);
  if (result.ok) {
    console.log(`OK ${stage}: aprobación vigente.`);
    printApproved(result.approval);
    process.exit(0);
  }
  console.error(`BLOQUEADO ${stage}: ${result.message}`);
  process.exit(1);
}

if (stage === approval.CONTACT) {
  const result = approval.approveContact(project, { note });
  if (!result.ok) {
    console.error(`No se registró la aprobación de contact.\n${result.message}`);
    process.exit(1);
  }
  printApproved(result.record);
  console.log('\nSiguiente etapa: draft completo a resolución de revisión.');
  console.log(`  node kit/render.js --project ${approval.cliProjectPath(project)} --profile draft --format jpeg`);
  process.exit(0);
}

const result = approval.approveDraft(project, { note, framesDir });
if (!result.ok) {
  console.error(`No se registró la aprobación de draft.\n${result.message}`);
  process.exit(1);
}
printApproved(result.record);
console.log('\nSiguiente etapa: master a resolución nativa.');
console.log(`  node kit/render.js --project ${approval.cliProjectPath(project)} --profile master`);
process.exit(0);
