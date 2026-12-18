import api from './api';

export const listFleet     = (p = {}) => api.get('/fleet', { params: p }).then(r => r.data.data);
export const createFleet   = (d)      => api.post('/fleet', d).then(r => r.data.data);
export const updateFleet   = (id, d)  => api.put(`/fleet/${id}`, d).then(r => r.data.data);
export const deleteFleet   = (id)     => api.delete(`/fleet/${id}`);
export const getFleetAvailability = (unitId, date)  => api.get('/fleet/availability', { params: { unit_id: unitId, date } }).then(r => r.data.data);
