'use strict';

module.exports = function installEquipment(app, admin, db) {
  require('./equipment-rates')(app, db, admin);
};
