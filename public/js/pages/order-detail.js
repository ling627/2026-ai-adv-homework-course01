const { createApp, ref, onMounted } = Vue;

createApp({
  setup() {
    if (!Auth.requireAuth()) return {};

    const el = document.getElementById('app');
    const orderId = el.dataset.orderId;
    // 從綠界導回時網址帶 ?payment=return，需主動查詢付款結果
    const initialPayment = el.dataset.paymentResult || null;
    const paymentResult = ref(initialPayment === 'return' ? 'checking' : initialPayment);
    const paymentDetail = ref('');

    const order = ref(null);
    const loading = ref(true);
    const paying = ref(false);
    const redirecting = ref(false);
    const querying = ref(false);
    // ATM／超商代碼／條碼取號後的繳費資訊（後端以 QueryPaymentInfo 主動查詢取得）
    const paymentInfo = ref(null);

    const statusMap = {
      pending: { label: '待付款', cls: 'bg-apricot/20 text-apricot' },
      paid: { label: '已付款', cls: 'bg-sage/20 text-sage' },
      failed: { label: '付款失敗', cls: 'bg-red-100 text-red-600' },
    };

    const paymentMessages = {
      success: { text: '付款成功！感謝您的購買。', cls: 'bg-sage/10 text-sage border border-sage/20' },
      failed: { text: '付款失敗，請重試。', cls: 'bg-red-50 text-red-600 border border-red-100' },
      cancel: { text: '付款已取消。', cls: 'bg-apricot/10 text-apricot border border-apricot/20' },
      checking: { text: '正在向綠界查詢付款結果...', cls: 'bg-apricot/10 text-apricot border border-apricot/20' },
      pending: { text: '尚未完成付款，可稍後再查詢或重新付款。', cls: 'bg-apricot/10 text-apricot border border-apricot/20' },
      error: { text: '查詢付款結果失敗，請稍後再試。', cls: 'bg-red-50 text-red-600 border border-red-100' },
    };

    function setPaymentMessage(key, detail) {
      paymentResult.value = key;
      paymentDetail.value = detail || '';
    }

    async function simulatePay(action) {
      if (!order.value || paying.value) return;
      paying.value = true;
      try {
        const res = await apiFetch('/api/orders/' + order.value.id + '/pay', {
          method: 'PATCH',
          body: JSON.stringify({ action })
        });
        order.value = res.data;
        setPaymentMessage(action === 'success' ? 'success' : 'failed');
      } catch (e) {
        Notification.show('付款處理失敗', 'error');
      } finally {
        paying.value = false;
      }
    }

    function handlePaySuccess() { simulatePay('success'); }
    function handlePayFail() { simulatePay('fail'); }

    // 取得綠界付款參數後，以隱藏表單整頁 POST 到綠界付款頁（不可用 iframe）
    async function handleEcpayCheckout() {
      if (!order.value || redirecting.value) return;
      redirecting.value = true;
      try {
        const res = await apiFetch('/api/orders/' + order.value.id + '/ecpay/checkout', { method: 'POST' });
        const form = document.createElement('form');
        form.method = 'POST';
        form.action = res.data.action_url;
        form.style.display = 'none';
        Object.entries(res.data.params).forEach(function ([name, value]) {
          const input = document.createElement('input');
          input.type = 'hidden';
          input.name = name;
          input.value = value;
          form.appendChild(input);
        });
        document.body.appendChild(form);
        form.submit();
      } catch (e) {
        Notification.show((e && e.data && e.data.message) || '無法前往綠界付款', 'error');
        redirecting.value = false;
      }
    }

    // 主動向綠界查詢付款結果（本機收不到綠界 Server 通知）
    async function handleEcpayQuery() {
      if (!order.value || querying.value) return;
      querying.value = true;
      setPaymentMessage('checking');
      try {
        const res = await apiFetch('/api/orders/' + order.value.id + '/ecpay/query', { method: 'POST' });
        order.value = res.data.order;
        paymentInfo.value = (res.data.payment && res.data.payment.payment_info) || null;
        if (res.data.order.status === 'paid') {
          setPaymentMessage('success');
        } else {
          setPaymentMessage('pending', res.message);
        }
      } catch (e) {
        if (e && e.data && e.data.error === 'NO_PAYMENT') {
          setPaymentMessage(null);
          Notification.show('此訂單尚未前往綠界付款', 'error');
        } else {
          setPaymentMessage('error', e && e.data && e.data.message);
        }
      } finally {
        querying.value = false;
      }
    }

    onMounted(async function () {
      try {
        const res = await apiFetch('/api/orders/' + orderId);
        order.value = res.data;
        paymentInfo.value = (res.data.ecpay_payment && res.data.ecpay_payment.payment_info) || null;
      } catch (e) {
        Notification.show('載入訂單失敗', 'error');
      } finally {
        loading.value = false;
      }

      if (initialPayment === 'return' && order.value) {
        // 清掉網址參數，避免重新整理時重複觸發
        history.replaceState(null, '', window.location.pathname);
        handleEcpayQuery();
      }
    });

    return {
      order, loading, paying, redirecting, querying, paymentResult, paymentDetail, paymentInfo,
      statusMap, paymentMessages,
      handlePaySuccess, handlePayFail, handleEcpayCheckout, handleEcpayQuery
    };
  }
}).mount('#app');
