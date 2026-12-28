// bulgu-semalar testlerinin ortak parçaları
import { findingsFor } from '../src/rules/plc.js';
/** PLC.SAYFAESKI bulgularının iletileri */
export const plcRules = (doc) => findingsFor({ doc }).filter((f) => f.code === 'PLC.SAYFAESKI').map((f) => f.message);
