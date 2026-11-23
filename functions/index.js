const functions = require("firebase-functions/v1");

exports.parseReceipt = require("./parseReceipt").parseReceipt;
exports.processSquarePayment = require('./payments').processSquarePayment;
exports.syncSquareOrders = require('./orders').syncSquareOrders;
exports.syncSquareOrdersCron = require('./orders').syncSquareOrdersCron;
exports.handleSquareWebhook = require('./orders').handleSquareWebhook;
exports.updateSquareOrderStatus = require('./orders').updateSquareOrderStatus;
exports.updateLiveStats = require('./orders').updateLiveStats;
exports.releaseScheduledOrders = require('./orders').releaseScheduledOrders;
exports.verifyKdsPin = require('./auth').verifyKdsPin;
exports.renderBlogPage = require('./ssr').renderBlogPage;
exports.renderItemPage = require('./ssr').renderItemPage;
exports.renderAreaPage = require('./ssr').renderAreaPage;
exports.renderSitemap = require('./ssr').renderSitemap;
exports.onNewCateringInquiry = require('./catering').onNewCateringInquiry;
exports.generateSeoBlog = require('./blogGen').generateSeoBlog;
exports.renderBlogIndex = require('./ssr').renderBlogIndex;
exports.serveMenuImage = require('./images').serveMenuImage;
exports.syncGoogleHours = require('./syncGoogleHours').syncGoogleHours;
// Uncomment below to enable daily auto-sync of Google Maps hours at 3 AM LA time:
// exports.syncGoogleHoursCron = require('./syncGoogleHours').syncGoogleHoursCron;
exports.checkInventoryDeadlinesCron = require('./inventory').checkInventoryDeadlinesCron;

exports.renderRetailItemPage = require('./ssr').renderRetailItemPage; 
exports.processRetailPayment = require('./payments').processRetailPayment;
exports.getShippingRates = require('./payments').getShippingRates;
exports.purchaseShippingLabel = require('./payments').purchaseShippingLabel;
exports.renderShopCatalog = require("./ssr").renderShopCatalog;
exports.submitRetailReview = require('./reviews').submitRetailReview;

exports.lookupCustomer = require('./customers').lookupCustomer;
exports.getOrderHistory = require('./customers').getOrderHistory;
exports.setCustomerPin = require('./customers').setCustomerPin;
exports.toggleFavorite = require('./customers').toggleFavorite;
exports.removeSavedCard = require('./customers').removeSavedCard;
exports.getAuthCustomerProfile = require('./customers').getAuthCustomerProfile;
exports.syncAuthCustomer = require('./customers').syncAuthCustomer;
exports.redeemLoyaltyReward = require('./customers').redeemLoyaltyReward;

// Nodemailer Order Receipts & Notifications
exports.onOrderCreatedEmail = require('./emails').onOrderCreatedEmail;
exports.onOrderStatusUpdatedEmail = require('./emails').onOrderStatusUpdatedEmail;
exports.onRetailOrderCreatedEmail = require('./emails').onRetailOrderCreatedEmail;

exports.registerApplePayDomain = require('./payments').registerApplePayDomain;
exports.refundSquarePayment = require('./orders').refundSquarePayment;

exports.getOrderTracking = require('./orders').getOrderTracking;
exports.getReorderItems = require('./orders').getReorderItems;
exports.getWaitTimeForecast = require('./orders').getWaitTimeForecast;

// Catering Quote & Payment System
exports.lookupCustomerQuote = require('./catering-quotes').lookupCustomerQuote;
exports.acceptCateringQuote = require('./catering-quotes').acceptCateringQuote;
exports.payCateringDeposit = require('./catering-quotes').payCateringDeposit;
exports.sendCateringQuoteEmail = require('./catering-quotes').sendCateringQuoteEmail;

// Catering Package Builder System
exports.submitCateringPackageRequest = require('./catering-packages').submitCateringPackageRequest;
exports.convertPackageRequestToQuote = require('./catering-packages').convertPackageRequestToQuote;

// Catering Agreements, Waivers & Penalty System
exports.createCateringWaiver = require('./catering-agreements').createCateringWaiver;
exports.updateCateringWaiver = require('./catering-agreements').updateCateringWaiver;
exports.lookupCateringWaiver = require('./catering-agreements').lookupCateringWaiver;
exports.signCateringWaiver = require('./catering-agreements').signCateringWaiver;
exports.payWaiverDeposit = require('./catering-agreements').payWaiverDeposit;
exports.markWaiverCashReceived = require('./catering-agreements').markWaiverCashReceived;
exports.updateCustomerCateringRequests = require('./catering-agreements').updateCustomerCateringRequests;
exports.sendCateringWaiverEmail = require('./catering-agreements').sendCateringWaiverEmail;

// Payroll, CA Pay Stubs, & Tax Filing System
exports.syncSquarePayrollData = require('./payroll').syncSquarePayrollData;
exports.approvePayrollRun = require('./payroll').approvePayrollRun;
exports.voidPayrollRun = require('./payroll').voidPayrollRun;
exports.sendPayStubEmails = require('./payroll').sendPayStubEmails;
exports.submitOrRecordTaxFiling = require('./payroll').submitOrRecordTaxFiling;
exports.checkPayrollTaxDeadlinesCron = require('./payroll').checkPayrollTaxDeadlinesCron;

// Employee Time Clock & Meal Break System (CA Labor Code Compliant)
exports.getEmployeeClockStatus = require('./payroll').getEmployeeClockStatus;
exports.clockInEmployee = require('./payroll').clockInEmployee;
exports.recordBreakPunch = require('./payroll').recordBreakPunch;
exports.clockOutEmployee = require('./payroll').clockOutEmployee;
exports.syncTimecardsToPayroll = require('./payroll').syncTimecardsToPayroll;
exports.adjustTimecardManager = require('./payroll').adjustTimecardManager;

// Employee Self-Service Portal & Careers Application Engine
exports.employeePortalLogin = require('./payroll').employeePortalLogin;
exports.getEmployeePortalData = require('./payroll').getEmployeePortalData;
exports.submitJobApplication = require('./payroll').submitJobApplication;

// Bigi Awasaana POS System (Phase 2 & 3 Server Authority, Pairing & Checkout Sessions)
exports.validateAndSavePosDraft = require('./pos').validateAndSavePosDraft;
exports.claimPosDraft = require('./pos').claimPosDraft;
exports.releasePosDraft = require('./pos').releasePosDraft;
exports.cancelPosDraft = require('./pos').cancelPosDraft;
exports.listPosDrafts = require('./pos').listPosDrafts;
exports.submitPosOrder = require('./pos').submitPosOrder;
exports.createDevicePairingCode = require('./pos').createDevicePairingCode;
exports.completeDevicePairing = require('./pos').completeDevicePairing;
exports.createPosCheckoutSession = require('./pos').createPosCheckoutSession;
exports.confirmSessionTipAndTotal = require('./pos').confirmSessionTipAndTotal;
exports.updatePosCheckoutSession = require('./pos').updatePosCheckoutSession;
exports.completePosCheckoutPayment = require('./pos').completePosCheckoutPayment;
exports.recordDeviceHeartbeat = require('./pos').recordDeviceHeartbeat;
exports.getDeviceStatus = require('./pos').getDeviceStatus;
exports.getActiveCheckoutSessionForDevice = require('./pos').getActiveCheckoutSessionForDevice;
exports.posDeviceApi = require('./pos').posDeviceApi;
exports.cancelPosCheckoutSession = require('./pos').cancelPosCheckoutSession;
exports.getPosCheckoutSession = require('./pos').getPosCheckoutSession;

// Bigi Awasaana POS System (Phase 3E Square Terminal Fallback Integration)
exports.createTerminalDeviceCode = require('./terminalCheckout').createTerminalDeviceCode;
exports.getTerminalDeviceCode = require('./terminalCheckout').getTerminalDeviceCode;
exports.createSquareTerminalCheckout = require('./terminalCheckout').createSquareTerminalCheckout;
exports.getSquareTerminalCheckoutStatus = require('./terminalCheckout').getSquareTerminalCheckoutStatus;
exports.cancelSquareTerminalCheckout = require('./terminalCheckout').cancelSquareTerminalCheckout;




