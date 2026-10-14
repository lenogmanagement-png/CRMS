'use strict';

// The Cost Register remains an inactive, read-only foundation.
module.exports = function installEquipment(app, admin, db) {
  require('./equipment-rates')(app, db, admin);
  for (const directory of ['costs']) {
    app.get('/api/equipment/' + directory, admin.requirePerm('equipment', 'view'), (req, res) => {
      const entity = req.query.entity || 'all';
      if (!['all', 'lsb', 'lsk', 'sp'].includes(entity)) {
        return res.status(400).json({ error: 'Select a valid entity.' });
      }
      res.json({ records: [], entity, importsEnabled: false });
    });
  }
};
