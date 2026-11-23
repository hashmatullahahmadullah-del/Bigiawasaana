const functions = require("firebase-functions/v1");

Object.defineProperty(exports, 'parseReceipt', { get: () => require("./parseReceipt").parseReceipt, enumerable: true, configurable: true });
Object.defineProperty(exports, 'processSquarePayment', { get: () => require('./payments').processSquarePayment, enumerable: true, configurable: true });
Object.defineProperty(exports, 'syncSquareOrders', { get: () => require('./orders').syncSquareOrders, enumerable: true, configurable: true });
Object.defineProperty(exports, 'syncSquareOrdersCron', { get: () => require('./orders').syncSquareOrdersCron, enumerable: true, configurable: true });
Object.defineProperty(exports, 'handleSquareWebhook', { get: () => require('./orders').handleSquareWebhook, enumerable: true, configurable: true });
Object.defineProperty(exports, 'updateSquareOrderStatus', { get: () => require('./orders').updateSquareOrderStatus, enumerable: true, configurable: true });
Object.defineProperty(exports, 'updateLiveStats', { get: () => require('./orders').updateLiveStats, enumerable: true, configurable: true });
Object.defineProperty(exports, 'releaseScheduledOrders', { get: () => require('./orders').releaseScheduledOrders, enumerable: true, configurable: true });
Object.defineProperty(exports, 'verifyKdsPin', { get: () => require('./auth').verifyKdsPin, enumerable: true, configurable: true });
Object.defineProperty(exports, 'renderBlogPage', { get: () => require('./ssr').renderBlogPage, enumerable: true, configurable: true });
Object.defineProperty(exports, 'renderItemPage', { get: () => require('./ssr').renderItemPage, enumerable: true, configurable: true });
Object.defineProperty(exports, 'renderAreaPage', { get: () => require('./ssr').renderAreaPage, enumerable: true, configurable: true });
Object.defineProperty(exports, 'renderSitemap', { get: () => require('./ssr').renderSitemap, enumerable: true, configurable: true });
Object.defineProperty(exports, 'onNewCateringInquiry', { get: () => require('./catering').onNewCateringInquiry, enumerable: true, configurable: true });
Object.defineProperty(exports, 'generateSeoBlog', { get: () => require('./blogGen').generateSeoBlog, enumerable: true, configurable: true });
Object.defineProperty(exports, 'renderBlogIndex', { get: () => require('./ssr').renderBlogIndex, enumerable: true, configurable: true });
Object.defineProperty(exports, 'serveMenuImage', { get: () => require('./images').serveMenuImage, enumerable: true, configurable: true });
Object.defineProperty(exports, 'syncGoogleHours', { get: () => require('./syncGoogleHours').syncGoogleHours, enumerable: true, configurable: true });
// Uncomment below to enable daily auto-sync of Google Maps hours at 3 AM LA time:
// Object.defineProperty(exports, 'syncGoogleHoursCron', { get: () => require('./syncGoogleHours').syncGoogleHoursCron, enumerable: true, configurable: true });
Object.defineProperty(exports, 'checkInventoryDeadlinesCron', { get: () => require('./inventory').checkInventoryDeadlinesCron, enumerable: true, configurable: true });

Object.defineProperty(exports, 'renderRetailItemPage', { get: () => require('./ssr').renderRetailItemPage, enumerable: true, configurable: true }); 
Object.defineProperty(exports, 'processRetailPayment', { get: () => require('./payments').processRetailPayment, enumerable: true, configurable: true });
Object.defineProperty(exports, 'getShippingRates', { get: () => require('./payments').getShippingRates, enumerable: true, configurable: true });
Object.defineProperty(exports, 'purchaseShippingLabel', { get: () => require('./payments').purchaseShippingLabel, enumerable: true, configurable: true });
Object.defineProperty(exports, 'renderShopCatalog', { get: () => require("./ssr").renderShopCatalog, enumerable: true, configurable: true });
Object.defineProperty(exports, 'submitRetailReview', { get: () => require('./reviews').submitRetailReview, enumerable: true, configurable: true });

Object.defineProperty(exports, 'lookupCustomer', { get: () => require('./customers').lookupCustomer, enumerable: true, configurable: true });
Object.defineProperty(exports, 'getOrderHistory', { get: () => require('./customers').getOrderHistory, enumerable: true, configurable: true });
Object.defineProperty(exports, 'setCustomerPin', { get: () => require('./customers').setCustomerPin, enumerable: true, configurable: true });
Object.defineProperty(exports, 'toggleFavorite', { get: () => require('./customers').toggleFavorite, enumerable: true, configurable: true });
Object.defineProperty(exports, 'removeSavedCard', { get: () => require('./customers').removeSavedCard, enumerable: true, configurable: true });
Object.defineProperty(exports, 'getAuthCustomerProfile', { get: () => require('./customers').getAuthCustomerProfile, enumerable: true, configurable: true });
Object.defineProperty(exports, 'syncAuthCustomer', { get: () => require('./customers').syncAuthCustomer, enumerable: true, configurable: true });
Object.defineProperty(exports, 'redeemLoyaltyReward', { get: () => require('./customers').redeemLoyaltyReward, enumerable: true, configurable: true });

// Nodemailer Order Receipts & Notifications
Object.defineProperty(exports, 'onOrderCreatedEmail', { get: () => require('./emails').onOrderCreatedEmail, enumerable: true, configurable: true });
Object.defineProperty(exports, 'onOrderStatusUpdatedEmail', { get: () => require('./emails').onOrderStatusUpdatedEmail, enumerable: true, configurable: true });
Object.defineProperty(exports, 'onRetailOrderCreatedEmail', { get: () => require('./emails').onRetailOrderCreatedEmail, enumerable: true, configurable: true });

Object.defineProperty(exports, 'registerApplePayDomain', { get: () => require('./payments').registerApplePayDomain, enumerable: true, configurable: true });
Object.defineProperty(exports, 'refundSquarePayment', { get: () => require('./orders').refundSquarePayment, enumerable: true, configurable: true });

Object.defineProperty(exports, 'getOrderTracking', { get: () => require('./orders').getOrderTracking, enumerable: true, configurable: true });
Object.defineProperty(exports, 'getReorderItems', { get: () => require('./orders').getReorderItems, enumerable: true, configurable: true });
Object.defineProperty(exports, 'getWaitTimeForecast', { get: () => require('./orders').getWaitTimeForecast, enumerable: true, configurable: true });

// Catering Quote & Payment System
Object.defineProperty(exports, 'lookupCustomerQuote', { get: () => require('./catering-quotes').lookupCustomerQuote, enumerable: true, configurable: true });
Object.defineProperty(exports, 'acceptCateringQuote', { get: () => require('./catering-quotes').acceptCateringQuote, enumerable: true, configurable: true });
Object.defineProperty(exports, 'payCateringDeposit', { get: () => require('./catering-quotes').payCateringDeposit, enumerable: true, configurable: true });
Object.defineProperty(exports, 'sendCateringQuoteEmail', { get: () => require('./catering-quotes').sendCateringQuoteEmail, enumerable: true, configurable: true });

// Catering Package Builder System
Object.defineProperty(exports, 'submitCateringPackageRequest', { get: () => require('./catering-packages').submitCateringPackageRequest, enumerable: true, configurable: true });
Object.defineProperty(exports, 'convertPackageRequestToQuote', { get: () => require('./catering-packages').convertPackageRequestToQuote, enumerable: true, configurable: true });

// Catering Agreements, Waivers & Penalty System
Object.defineProperty(exports, 'createCateringWaiver', { get: () => require('./catering-agreements').createCateringWaiver, enumerable: true, configurable: true });
Object.defineProperty(exports, 'updateCateringWaiver', { get: () => require('./catering-agreements').updateCateringWaiver, enumerable: true, configurable: true });
Object.defineProperty(exports, 'lookupCateringWaiver', { get: () => require('./catering-agreements').lookupCateringWaiver, enumerable: true, configurable: true });
Object.defineProperty(exports, 'signCateringWaiver', { get: () => require('./catering-agreements').signCateringWaiver, enumerable: true, configurable: true });
Object.defineProperty(exports, 'payWaiverDeposit', { get: () => require('./catering-agreements').payWaiverDeposit, enumerable: true, configurable: true });
Object.defineProperty(exports, 'markWaiverCashReceived', { get: () => require('./catering-agreements').markWaiverCashReceived, enumerable: true, configurable: true });
Object.defineProperty(exports, 'updateCustomerCateringRequests', { get: () => require('./catering-agreements').updateCustomerCateringRequests, enumerable: true, configurable: true });
Object.defineProperty(exports, 'sendCateringWaiverEmail', { get: () => require('./catering-agreements').sendCateringWaiverEmail, enumerable: true, configurable: true });

// Payroll, CA Pay Stubs, & Tax Filing System
Object.defineProperty(exports, 'syncSquarePayrollData', { get: () => require('./payroll').syncSquarePayrollData, enumerable: true, configurable: true });
Object.defineProperty(exports, 'approvePayrollRun', { get: () => require('./payroll').approvePayrollRun, enumerable: true, configurable: true });
Object.defineProperty(exports, 'voidPayrollRun', { get: () => require('./payroll').voidPayrollRun, enumerable: true, configurable: true });
Object.defineProperty(exports, 'sendPayStubEmails', { get: () => require('./payroll').sendPayStubEmails, enumerable: true, configurable: true });
Object.defineProperty(exports, 'submitOrRecordTaxFiling', { get: () => require('./payroll').submitOrRecordTaxFiling, enumerable: true, configurable: true });
Object.defineProperty(exports, 'checkPayrollTaxDeadlinesCron', { get: () => require('./payroll').checkPayrollTaxDeadlinesCron, enumerable: true, configurable: true });

// Employee Time Clock & Meal Break System (CA Labor Code Compliant)
Object.defineProperty(exports, 'getEmployeeClockStatus', { get: () => require('./payroll').getEmployeeClockStatus, enumerable: true, configurable: true });
Object.defineProperty(exports, 'clockInEmployee', { get: () => require('./payroll').clockInEmployee, enumerable: true, configurable: true });
Object.defineProperty(exports, 'recordBreakPunch', { get: () => require('./payroll').recordBreakPunch, enumerable: true, configurable: true });
Object.defineProperty(exports, 'clockOutEmployee', { get: () => require('./payroll').clockOutEmployee, enumerable: true, configurable: true });
Object.defineProperty(exports, 'syncTimecardsToPayroll', { get: () => require('./payroll').syncTimecardsToPayroll, enumerable: true, configurable: true });
Object.defineProperty(exports, 'adjustTimecardManager', { get: () => require('./payroll').adjustTimecardManager, enumerable: true, configurable: true });

// Employee Self-Service Portal & Careers Application Engine
Object.defineProperty(exports, 'employeePortalLogin', { get: () => require('./payroll').employeePortalLogin, enumerable: true, configurable: true });
Object.defineProperty(exports, 'getEmployeePortalData', { get: () => require('./payroll').getEmployeePortalData, enumerable: true, configurable: true });
Object.defineProperty(exports, 'submitJobApplication', { get: () => require('./payroll').submitJobApplication, enumerable: true, configurable: true });

// Bigi Awasaana POS System (Phase 2 & 3 Server Authority, Pairing & Checkout Sessions)
Object.defineProperty(exports, 'validateAndSavePosDraft', { get: () => require('./pos').validateAndSavePosDraft, enumerable: true, configurable: true });
Object.defineProperty(exports, 'claimPosDraft', { get: () => require('./pos').claimPosDraft, enumerable: true, configurable: true });
Object.defineProperty(exports, 'releasePosDraft', { get: () => require('./pos').releasePosDraft, enumerable: true, configurable: true });
Object.defineProperty(exports, 'cancelPosDraft', { get: () => require('./pos').cancelPosDraft, enumerable: true, configurable: true });
Object.defineProperty(exports, 'listPosDrafts', { get: () => require('./pos').listPosDrafts, enumerable: true, configurable: true });
Object.defineProperty(exports, 'submitPosOrder', { get: () => require('./pos').submitPosOrder, enumerable: true, configurable: true });
Object.defineProperty(exports, 'createDevicePairingCode', { get: () => require('./pos').createDevicePairingCode, enumerable: true, configurable: true });
Object.defineProperty(exports, 'completeDevicePairing', { get: () => require('./pos').completeDevicePairing, enumerable: true, configurable: true });
Object.defineProperty(exports, 'createPosCheckoutSession', { get: () => require('./pos').createPosCheckoutSession, enumerable: true, configurable: true });
Object.defineProperty(exports, 'confirmSessionTipAndTotal', { get: () => require('./pos').confirmSessionTipAndTotal, enumerable: true, configurable: true });
Object.defineProperty(exports, 'updatePosCheckoutSession', { get: () => require('./pos').updatePosCheckoutSession, enumerable: true, configurable: true });
Object.defineProperty(exports, 'completePosCheckoutPayment', { get: () => require('./pos').completePosCheckoutPayment, enumerable: true, configurable: true });
Object.defineProperty(exports, 'recordDeviceHeartbeat', { get: () => require('./pos').recordDeviceHeartbeat, enumerable: true, configurable: true });
Object.defineProperty(exports, 'getDeviceStatus', { get: () => require('./pos').getDeviceStatus, enumerable: true, configurable: true });
Object.defineProperty(exports, 'getActiveCheckoutSessionForDevice', { get: () => require('./pos').getActiveCheckoutSessionForDevice, enumerable: true, configurable: true });
Object.defineProperty(exports, 'posDeviceApi', { get: () => require('./pos').posDeviceApi, enumerable: true, configurable: true });
Object.defineProperty(exports, 'cancelPosCheckoutSession', { get: () => require('./pos').cancelPosCheckoutSession, enumerable: true, configurable: true });
Object.defineProperty(exports, 'getPosCheckoutSession', { get: () => require('./pos').getPosCheckoutSession, enumerable: true, configurable: true });

// Bigi Awasaana POS System (Phase 3E Square Terminal Fallback Integration)
Object.defineProperty(exports, 'createTerminalDeviceCode', { get: () => require('./terminalCheckout').createTerminalDeviceCode, enumerable: true, configurable: true });
Object.defineProperty(exports, 'getTerminalDeviceCode', { get: () => require('./terminalCheckout').getTerminalDeviceCode, enumerable: true, configurable: true });
Object.defineProperty(exports, 'createSquareTerminalCheckout', { get: () => require('./terminalCheckout').createSquareTerminalCheckout, enumerable: true, configurable: true });
Object.defineProperty(exports, 'getSquareTerminalCheckoutStatus', { get: () => require('./terminalCheckout').getSquareTerminalCheckoutStatus, enumerable: true, configurable: true });
Object.defineProperty(exports, 'cancelSquareTerminalCheckout', { get: () => require('./terminalCheckout').cancelSquareTerminalCheckout, enumerable: true, configurable: true });




