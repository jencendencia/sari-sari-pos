const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  // Window (the app draws its own title bar)
  closeWindow: () => ipcRenderer.send('window:close'),

  // Inventory
  listProducts: () => ipcRenderer.invoke('products:list'),
  saveProduct: (product) => ipcRenderer.invoke('products:save', product),
  deleteProduct: (id) => ipcRenderer.invoke('products:delete', id),
  findByBarcode: (code) => ipcRenderer.invoke('products:findByBarcode', code),
  addStock: (id, qty) => ipcRenderer.invoke('stock:add', { id, qty }),
  stockHistory: (id) => ipcRenderer.invoke('stock:history', id),
  lookupBarcode: (code) => ipcRenderer.invoke('products:lookupBarcode', code),

  // Sales
  createSale: (sale) => ipcRenderer.invoke('sales:create', sale),
  listSales: (limit) => ipcRenderer.invoke('sales:list', limit),
  voidSale: (id) => ipcRenderer.invoke('sales:void', id),
  hideSale: (id, hidden) => ipcRenderer.invoke('sales:hide', { id, hidden }),
  salesBetween: (from, to) => ipcRenderer.invoke('sales:between', from, to),
  searchSales: (query) => ipcRenderer.invoke('sales:search', query),

  // Utang: sales charged to a name, and the part payments made against them
  listCredit: () => ipcRenderer.invoke('credit:list'),
  creditPayments: (limit) => ipcRenderer.invoke('credit:payments', limit),
  payCredit: (id, amount) => ipcRenderer.invoke('credit:pay', { id, amount }),

  // GCash cash in / cash out, kept apart from the sales
  listGcash: (limit) => ipcRenderer.invoke('gcash:list', limit),
  createGcash: (entry) => ipcRenderer.invoke('gcash:create', entry),
  updateGcash: (entry) => ipcRenderer.invoke('gcash:update', entry),
  deleteGcash: (id) => ipcRenderer.invoke('gcash:delete', id),
  gcashForDay: (from, to) => ipcRenderer.invoke('gcash:day', { from, to }),
  gcashTotals: (from, to) => ipcRenderer.invoke('gcash:totals', { from, to }),

  // The GCash float left for cash-outs (one figure per day)
  getGcashFund: (day) => ipcRenderer.invoke('gcash:fund-get', day),
  setGcashFund: (day, amount) => ipcRenderer.invoke('gcash:fund-set', { day, amount }),

  // Load bought on Shopee and sold to a client, with the profit between them
  listLoads: (limit) => ipcRenderer.invoke('loads:list', limit),
  loadTotals: (from, to) => ipcRenderer.invoke('loads:totals', { from, to }),
  createLoad: (entry) => ipcRenderer.invoke('loads:create', entry),
  deleteLoad: (id) => ipcRenderer.invoke('loads:delete', id),

  // Money the store holds, listed by where it came from
  moneyOverview: (from, to) => ipcRenderer.invoke('money:overview', { from, to }),
  createMoney: (entry) => ipcRenderer.invoke('money:create', entry),
  recountMoney: (id, source) => ipcRenderer.invoke('money:recount', { id, source }),
  deleteMoney: (id) => ipcRenderer.invoke('money:delete', id),

  // The day's close: the figures End today counted, kept for that day
  closeDay: (payload) => ipcRenderer.invoke('money:close-day', payload),
  getDayClose: (day) => ipcRenderer.invoke('money:close-get', day),

  // Frozen sales (hold and recall)
  listHolds: () => ipcRenderer.invoke('holds:list'),
  freezeSale: (sale) => ipcRenderer.invoke('holds:create', sale),
  takeHold: (id) => ipcRenderer.invoke('holds:take', id),
  deleteHold: (id) => ipcRenderer.invoke('holds:delete', id),

  // Settings
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (settings) => ipcRenderer.invoke('settings:save', settings),

  // The PIN that guards void and delete
  voidPinStatus: () => ipcRenderer.invoke('pin:status'),
  setVoidPin: (pin) => ipcRenderer.invoke('pin:set', pin),
  checkVoidPin: (pin) => ipcRenderer.invoke('pin:check', pin),

  // Money for change (the float set aside for each day)
  getChangeFund: (day) => ipcRenderer.invoke('fund:get', day),
  setChangeFund: (day, amount) => ipcRenderer.invoke('fund:set', { day, amount }),
  changeFundBetween: (from, to) => ipcRenderer.invoke('fund:between', from, to),

  // Backup
  backupDatabase: () => ipcRenderer.invoke('db:backup'),
  openBackupFolder: () => ipcRenderer.invoke('db:openFolder'),
  restoreBackup: () => ipcRenderer.invoke('db:restore'),
  saveReportPdf: (html, name) => ipcRenderer.invoke('reports:pdf', { html, name }),

  // Activation (this copy of the app, and the computer it runs on)
  licenseStatus: () => ipcRenderer.invoke('license:status'),
  activateLicense: (key) => ipcRenderer.invoke('license:activate', key),
  machineId: () => ipcRenderer.invoke('license:machineId'),

  // Updates
  appVersion: () => ipcRenderer.invoke('app:version'),
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  downloadUpdate: () => ipcRenderer.invoke('update:download'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  onUpdateStatus: (handler) => {
    const listener = (_event, payload) => handler(payload);
    ipcRenderer.on('update:status', listener);
    return () => ipcRenderer.removeListener('update:status', listener);
  },

  // Pictures
  choosePicture: () => ipcRenderer.invoke('images:choose'),
  downloadPicture: (url) => ipcRenderer.invoke('images:download', url),
  searchPictures: (query) => ipcRenderer.invoke('images:search', query),
  pictureUrl: (filename) =>
    filename ? 'img://files/' + encodeURIComponent(filename) : null,
});
