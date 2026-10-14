'use strict';

// Read-only foundation. Equipment persistence and imports will be introduced
// after workbook formats are approved; installing this module writes no data.
module.exports = function installEquipment(app, admin) {
  for (const directory of ['rates', 'costs']) {
    app.get('/api/equipment/' + directory, admin.requirePerm('equipment', 'view'), (req, res) => {
      const entity = req.query.entity || 'all';
      if (!['all', 'lsb', 'lsk', 'sp'].includes(entity)) {
        return res.status(400).json({ error: 'Select a valid entity.' });
      }
      res.json({ records: [], entity, importsEnabled: false });
    });
  }
};
