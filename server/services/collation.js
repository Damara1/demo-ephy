const Result = require('../models/Result');
const PollingUnit = require('../models/PollingUnit');
const Ward = require('../models/Ward');
const Lga = require('../models/Lga');
const State = require('../models/State');
const Election = require('../models/Election');

function emptyTally(candidates) {
  return candidates.map((c) => ({
    candidateId: c._id,
    candidateName: c.name,
    party: c.party,
    votes: 0,
  }));
}

function mergeVotes(tallyMap, candidateVotes) {
  for (const cv of candidateVotes) {
    const key = String(cv.candidateId);
    if (!tallyMap[key]) {
      tallyMap[key] = {
        candidateId: cv.candidateId,
        candidateName: cv.candidateName,
        party: cv.party,
        votes: 0,
      };
    }
    tallyMap[key].votes += Number(cv.votes) || 0;
  }
}

async function getApprovedResults(electionId, filter = {}) {
  return Result.find({
    election: electionId,
    status: 'approved',
    isLatest: true,
    ...filter,
  }).lean();
}

async function collateByScope(electionId, scope = {}) {
  const election = await Election.findById(electionId).lean();
  if (!election) throw new Error('Election not found');

  const filter = {};
  if (scope.stateId) filter.state = scope.stateId;
  if (scope.lgaId) filter.lga = scope.lgaId;
  if (scope.wardId) filter.ward = scope.wardId;
  if (scope.pollingUnitId) filter.pollingUnit = scope.pollingUnitId;

  const results = await getApprovedResults(electionId, filter);
  const tallyMap = {};
  for (const c of election.candidates) {
    tallyMap[String(c._id)] = {
      candidateId: c._id,
      candidateName: c.name,
      party: c.party,
      votes: 0,
    };
  }

  let accreditedVoters = 0;
  let totalVotesCast = 0;
  let rejectedVotes = 0;

  for (const r of results) {
    mergeVotes(tallyMap, r.candidateVotes);
    accreditedVoters += r.accreditedVoters || 0;
    totalVotesCast += r.totalVotesCast || 0;
    rejectedVotes += r.rejectedVotes || 0;
  }

  return {
    electionId,
    scope,
    approvedCount: results.length,
    accreditedVoters,
    totalVotesCast,
    rejectedVotes,
    candidates: Object.values(tallyMap),
  };
}

async function collateHierarchy(electionId, { stateId, lgaId, wardId } = {}) {
  const election = await Election.findById(electionId).lean();
  if (!election) throw new Error('Election not found');

  if (wardId) {
    const units = await PollingUnit.find({ ward: wardId, isActive: true }).lean();
    const results = await getApprovedResults(electionId, { ward: wardId });
    const byPu = Object.fromEntries(results.map((r) => [String(r.pollingUnit), r]));

    const pollingUnits = units.map((pu) => {
      const r = byPu[String(pu._id)];
      return {
        pollingUnit: { id: pu._id, name: pu.name, code: pu.code },
        status: r ? 'approved' : 'missing',
        candidateVotes: r
          ? r.candidateVotes
          : emptyTally(election.candidates),
        accreditedVoters: r?.accreditedVoters || 0,
        totalVotesCast: r?.totalVotesCast || 0,
        rejectedVotes: r?.rejectedVotes || 0,
      };
    });

    const wardTotal = await collateByScope(electionId, { wardId });
    return { level: 'ward', pollingUnits, total: wardTotal };
  }

  if (lgaId) {
    const wards = await Ward.find({ lga: lgaId, isActive: true }).lean();
    const wardTotals = [];
    for (const ward of wards) {
      const total = await collateByScope(electionId, { wardId: ward._id });
      wardTotals.push({
        ward: { id: ward._id, name: ward.name, code: ward.code },
        ...total,
      });
    }
    const lgaTotal = await collateByScope(electionId, { lgaId });
    return { level: 'lga', wards: wardTotals, total: lgaTotal };
  }

  if (stateId) {
    const lgas = await Lga.find({ state: stateId, isActive: true }).lean();
    const lgaTotals = [];
    for (const lga of lgas) {
      const total = await collateByScope(electionId, { lgaId: lga._id });
      lgaTotals.push({
        lga: { id: lga._id, name: lga.name, code: lga.code },
        ...total,
      });
    }
    const stateTotal = await collateByScope(electionId, { stateId });
    return { level: 'state', lgas: lgaTotals, total: stateTotal };
  }

  const states = await State.find({ isActive: true }).lean();
  const stateTotals = [];
  for (const state of states) {
    const total = await collateByScope(electionId, { stateId: state._id });
    stateTotals.push({
      state: { id: state._id, name: state.name, code: state.code },
      ...total,
    });
  }
  const finalTotal = await collateByScope(electionId, {});
  return { level: 'national', states: stateTotals, total: finalTotal };
}

module.exports = {
  collateByScope,
  collateHierarchy,
  getApprovedResults,
};
