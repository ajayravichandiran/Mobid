
import 'dotenv/config';
import Razorpay from 'razorpay';

const keyId = process.env.RAZORPAY_KEY_ID;
const keySecret = process.env.RAZORPAY_KEY_SECRET;

if (
  process.env.RAZORPAY_MODE !== 'test' ||
  !keyId?.startsWith('rzp_test_') ||
  !keySecret
) {
  throw new Error('Razorpay Test Mode keys are required.');
}

const razorpay = new Razorpay({
  key_id: keyId,
  key_secret: keySecret
});

try {
  const order = await razorpay.orders.create({
    amount: 100,
    currency: 'INR',
    receipt: `bidmob_test_${Date.now()}`
  });

  console.log('Gateway connection successful!');
  console.log('Razorpay Order ID:', order.id);
  console.log('Amount in paise:', order.amount);
  console.log('Currency:', order.currency);
  console.log('Status:', order.status);

} catch (error) {
  console.error(
    'Razorpay test failed:',
    error.error?.description || error.message
  );
  process.exitCode = 1;
}
