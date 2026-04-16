import { initializeApp } from "https://www.gstatic.com/firebasejs/10.9.0/firebase-app.js";
import { taskContents } from './tasks_data.js';
import { getAuth, signInWithPopup, GoogleAuthProvider, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.9.0/firebase-auth.js";
import { getFirestore, doc, setDoc, getDoc, collection, getDocs } from "https://www.gstatic.com/firebasejs/10.9.0/firebase-firestore.js";

// ==========================================
// 1. DÁN ĐOẠN FIREBASE CONFIG CỦA BẠN VÀO ĐÂY
// ==========================================
const firebaseConfig = {
  apiKey: "AIzaSyBWw5ydfhZ3mtjyGkQJpoiwBCQ97NXT6wQ",
  authDomain: "masterychallenge-57b46.firebaseapp.com",
  projectId: "masterychallenge-57b46",
  storageBucket: "masterychallenge-57b46.firebasestorage.app",
  messagingSenderId: "531340960204",
  appId: "1:531340960204:web:48a7ea4a3bb4d32a017d69"
};

// Khởi tạo Firebase Đám Mây
let db;
let auth;
try {
    const app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    db = getFirestore(app);
} catch (e) {
    console.error("Firebase chưa được cấu hình đúng: ", e);
}

// ==========================================
// GAME STATE & CONFIGS
// ==========================================
const DAY_MS = 24 * 60 * 60 * 1000; 
const GRACE_PERIOD_MS = 3 * 60 * 60 * 1000; 
const UNLOCK_THRESHOLD_MS = DAY_MS - (4 * 60 * 60 * 1000); // Mở khóa trước deadline 4 tiếng (tức là sau 20 tiếng)
const totalTasks = 21;
let timerInterval;

let appState = { isJoined: false, tasks: {} };
let currentUser = null; // Sẽ chứa obj { uid, email, displayName, photoURL }
let currentPenaltyDay = null; 
let isAdminMode = false;

// ==========================================
// KHỞI ĐỘNG HỆ THỐNG
// ==========================================
document.addEventListener("DOMContentLoaded", () => {
    // Tự động tạo Ngày 3 đến 21 dựa trên mẫu của Bài 2
    const template = document.getElementById('task-day-2');
    const container = document.getElementById('dynamic-tasks-container');
    if (template && container) {
        for (let i = 3; i <= totalTasks; i++) {
            const clone = template.cloneNode(true);
            clone.id = `task-day-${i}`;
            
            const badge = clone.querySelector('.task-badge');
            if (badge) badge.innerText = `Ngày ${i}`;
            
            if (taskContents && taskContents[i]) {
                const titleEl = clone.querySelector('.task-title');
                if (titleEl) {
                    titleEl.innerText = taskContents[i].title;
                    titleEl.setAttribute('data-original-title', taskContents[i].title);
                }
                const sopEl = clone.querySelector('.task-sop');
                if (sopEl) sopEl.innerHTML = taskContents[i].sopHtml;
            } else {
                const titleEl = clone.querySelector('.task-title');
                if (titleEl) {
                    titleEl.innerText = `Nhiệm vụ bí mật Ngày ${i}`;
                    titleEl.setAttribute('data-original-title', `Nhiệm vụ bí mật Ngày ${i}`);
                }
                const sopEl = clone.querySelector('.task-sop');
                if (sopEl) sopEl.innerHTML = `<p style="color:var(--text-muted);">Nội dung bài tập đang được cập nhật...</p>`;
            }

            const timer = clone.querySelector('.timer');
            if (timer) timer.id = `timer-day-${i}`;
            const btn = clone.querySelector('.btn-submit');
            if (btn) btn.setAttribute('onclick', `submitTask(this, ${i})`);
            container.appendChild(clone);
        }
    }
    
    // Nếu chưa cấu hình Firebase, cứ hiện giao diện Local
    if (!auth) {
       initFallbackLocalMode();
       return;
    }

    // Bắt sự kiện Click Nút Đăng Nhập
    const loginBtn = document.getElementById('googleLoginBtn');
    if (loginBtn) {
        loginBtn.addEventListener('click', async () => {
            const provider = new GoogleAuthProvider();
            try {
                await signInWithPopup(auth, provider);
            } catch (error) {
                alert("Đăng nhập thất bại: " + error.message);
            }
        });
    }

    // Theo dõi trạng thái Đăng Nhập Đám Mây
    if(auth) {
        onAuthStateChanged(auth, async (user) => {
            if (user) {
                currentUser = {
                    uid: user.uid,
                    email: user.email,
                    name: user.displayName,
                    photo: user.photoURL
                };
                document.getElementById('userNameDisplay').innerText = currentUser.name;
                const avatar = document.getElementById('userAvatar');
                if(avatar && currentUser.photo) {
                     avatar.innerHTML = `<img src="${currentUser.photo}" style="width:100%; height:100%; border-radius:50%">`;
                }
                document.getElementById('authOverlay').classList.add('hidden');
                
                // Tải dữ liệu từ Firestore xuống
                await fetchUserStateFromCloud();
                
                timerInterval = setInterval(updateTimersUI, 1000);
            } else {
                document.getElementById('authOverlay').classList.remove('hidden');
            }
        });
    }

    document.getElementById('joinButton')?.addEventListener('click', joinChallenge);
});

function initFallbackLocalMode() {
    document.getElementById('authOverlay').classList.add('hidden');
    alert("Cảnh báo: Đang chạy ở chế độ Local Offline (Chưa kết nối Firebase). Toàn bộ dữ liệu chỉ lưu ảo trên máy này.");
    const saved = localStorage.getItem('mastery_state');
    if (saved) {
        appState = JSON.parse(saved);
        renderState();
    } else {
        appState = { isJoined: false, tasks: {} };
        for(let i=1; i<=totalTasks; i++) appState.tasks[i] = { status: 'locked', startTime: null };
        renderState();
    }
    timerInterval = setInterval(updateTimersUI, 1000);
}

async function fetchUserStateFromCloud() {
    if (!db || !currentUser) return;
    try {
        const docRef = doc(db, "students", currentUser.uid);
        const docSnap = await getDoc(docRef);
        if (docSnap.exists()) {
            appState = docSnap.data().appState;
        } else {
            // New user, push blank slate
            for(let i=1; i<=totalTasks; i++) appState.tasks[i] = { status: 'locked', startTime: null };
            await saveStateToCloud();
        }
        renderState();
    } catch (e) {
        console.error("Lỗi kéo data từ Cloud:", e);
    }
}

async function saveStateToCloud() {
    renderState(); // Hiển thị local ngay cho mượt
    if (!db || !currentUser) return;
    try {
        await setDoc(doc(db, "students", currentUser.uid), {
            name: currentUser.name,
            email: currentUser.email,
            appState: appState,
            lastUpdate: new Date().toISOString()
        }, { merge: true });
    } catch (e) {
        console.error("Lỗi lưu data lên Cloud:", e);
    }
}

// LOGOUT function
window.logout = function() {
    if(auth) {
        signOut(auth).then(() => { location.reload(); });
    } else {
        localStorage.removeItem('mastery_user');
        location.reload();
    }
};

window.toggleAdminMode = async function() {
    const code = prompt("Nhập mật khẩu Admin (Gợi ý chữ m...):");
    if(code === 'mastery') {
        isAdminMode = !isAdminMode;
        if(isAdminMode) {
             document.getElementById('adminPanelArea').classList.remove('hidden');
             await loadAllStudentsForAdmin();
        } else {
             document.getElementById('adminPanelArea').classList.add('hidden');
        }
        renderState();
    } else {
        alert("Sai mật khẩu, hãy cút!");
    }
};

window.allStudentsData = {};

async function loadAllStudentsForAdmin() {
    const listDiv = document.getElementById('adminStudentsList');
    if (!db) {
        listDiv.innerHTML = "<p>Lỗi: Firebase chưa được kết nối.</p>";
        return;
    }
    listDiv.innerHTML = "<p style='padding:20px; color:gray;'>⏳ Đang kéo dữ liệu tất cả học viên...</p>";
    
    try {
        const querySnapshot = await getDocs(collection(db, "students"));
        let html = "";
        window.allStudentsData = {};

        querySnapshot.forEach((doc) => {
            const data = doc.data();
            const uid = doc.id;
            window.allStudentsData[uid] = data;

            let sumPass = 0;
            let needsGrading = 0;
            for(let i=1; i<=totalTasks; i++) {
                const t = data.appState.tasks[i];
                if(t && t.submissionLink) {
                    if (t.status.startsWith('completed')) {
                       if(t.adminNote === "") { } // Already passed
                       else if (t.status === 'pending' || t.status === 'completed' || t.status === 'completed-late') needsGrading++; 
                       // Wait, my previous logic was: as soon as they submit, it becomes 'completed'.
                       // So if it's 'completed' but we haven't graded, it's just 'completed'. 
                    }
                    if(t.status === 'completed' || t.status === 'completed-late') needsGrading++;
                    sumPass++;
                }
            }
            html += `<div class="student-card" onclick="openStudentGrading('${uid}')">
                        <div class="s-name">${data.name || 'Khách'}</div>
                        <div class="s-email">${data.email || 'No email'}</div>
                        <div class="s-progress">Đã nộp: ${sumPass}/${totalTasks} bài</div>
                     </div>`;
        });
        if(html === "") html = "<p style='padding:20px;'>Chưa có học viên nào nộp bài.</p>";
        listDiv.innerHTML = html;
        document.getElementById('adminStudentDetail').innerHTML = `<div style="display:flex; height:100%; align-items:center; justify-content:center; color:var(--text-muted); font-size:18px;">👈 Chọn một học viên bên trái để bắt đầu chấm bài</div>`;
    } catch (e) {
        listDiv.innerHTML = "<p>❌ Lỗi quyền đọc Data: Chưa cấu hình Security Rule.</p>";
    }
}

window.openStudentGrading = function(uid) {
    const data = window.allStudentsData[uid];
    if(!data) return;
    
    // Highlight list
    document.querySelectorAll('.student-card').forEach(c => c.classList.remove('active'));
    event.currentTarget.classList.add('active');

    let html = `<h2 style="color:#fff; margin-bottom: 24px; font-size: 24px; border-bottom: 1px solid var(--border); padding-bottom: 15px;">Hồ sơ: <span style="color:var(--primary);">${data.name}</span></h2>`;
    let hasSubmissions = false;

    for(let i=1; i<=totalTasks; i++) {
        const t = data.appState.tasks[i];
        if (t && t.submissionLink) {
            hasSubmissions = true;
            let statusBadge = '';
            if (t.status === 'rejected') statusBadge = `<span style="background:var(--danger); padding:4px 8px; border-radius:4px; font-size:12px;">Đã Đánh Trượt: ${t.adminNote}</span>`;
            else if (t.status.startsWith('completed')) statusBadge = `<span style="background:var(--success); padding:4px 8px; border-radius:4px; font-size:12px;">Đã Nộp (Chờ Duyệt hoặc Đã Duyệt)</span>`;

            html += `
            <div class="grading-task-item" id="grade-task-${uid}-${i}">
                <div class="grading-task-header">
                    <div class="grading-task-title">Ngày ${i}</div>
                    ${statusBadge}
                </div>
                <a class="grading-link" href="${t.submissionLink.startsWith('http') ? t.submissionLink : '//'+t.submissionLink}" target="_blank">🔗 ${t.submissionLink}</a>
                <div class="grading-actions">
                    <button class="btn-approve" onclick="approveStudentTask('${uid}', ${i})">✅ Đạt (Pass)</button>
                    <button class="btn-reject" onclick="rejectStudentTask('${uid}', ${i})">❌ Không Đạt (Yêu cầu sửa)</button>
                </div>
            </div>`;
        }
    }
    
    if(!hasSubmissions) html += `<p style="color:var(--text-muted);">Học viên này chưa nộp bài nào cả.</p>`;
    document.getElementById('adminStudentDetail').innerHTML = html;
};

window.approveStudentTask = async function(uid, dayIndex) {
    if(!isAdminMode || !db) return;
    const data = window.allStudentsData[uid];
    data.appState.tasks[dayIndex].status = data.appState.tasks[dayIndex].isLateSubmission ? 'completed-late' : 'completed';
    data.appState.tasks[dayIndex].adminNote = "PASS";
    
    try {
        await setDoc(doc(db, "students", uid), { appState: data.appState }, { merge: true });
        document.getElementById(`grade-task-${uid}-${dayIndex}`).style.opacity = '0.5';
        document.querySelector(`#grade-task-${uid}-${dayIndex} .grading-actions`).innerHTML = `<span style="color:var(--success); font-weight:bold;">✅ Đã đánh giá ĐẠT.</span>`;
    } catch(e) { alert("Lỗi lưu DB: " + e); }
};

window.rejectStudentTask = async function(uid, dayIndex) {
    if(!isAdminMode || !db) return;
    const note = prompt(`Nói cho ${window.allStudentsData[uid].name} biết họ sai ở đâu để sửa:`);
    if(note !== null && note.trim() !== "") {
        const data = window.allStudentsData[uid];
        data.appState.tasks[dayIndex].status = 'rejected';
        data.appState.tasks[dayIndex].adminNote = note;
        try {
            await setDoc(doc(db, "students", uid), { appState: data.appState }, { merge: true });
            document.querySelector(`#grade-task-${uid}-${dayIndex} .grading-actions`).innerHTML = `<span style="color:var(--danger); font-weight:bold;">❌ Đã yêu cầu sửa: ${note}</span>`;
        } catch(e) { alert("Lỗi lưu DB: " + e); }
    }
};

// ==========================================
// GAMEPLAY LOGIC CHÍNH
// ==========================================
function joinChallenge() {
    appState.isJoined = true;
    appState.tasks[1] = { status: 'pending', startTime: Date.now() };
    saveStateToCloud();
    if(!auth){
        localStorage.setItem('mastery_state', JSON.stringify(appState));
    }
}

window.submitTask = function(btn, dayIndex) {
    const input = btn.previousElementSibling || btn.parentElement.querySelector('input, textarea');
    if (!input || !input.value.trim()) return alert('Chưa dán Link báo cáo!');
    
    const taskData = appState.tasks[dayIndex];
    const timePassedMs = Date.now() - taskData.startTime;
    
    taskData.submissionLink = input.value.trim(); 

    if (timePassedMs <= DAY_MS) {
        taskData.status = 'completed';
        taskData.isLateSubmission = false;
        
        if (dayIndex < totalTasks && (!appState.tasks[dayIndex + 1] || appState.tasks[dayIndex + 1].status === 'locked')) {
             appState.tasks[dayIndex + 1] = { status: 'pending', startTime: Date.now() };
        }
        saveStateToCloud();
        if(!auth){
            localStorage.setItem('mastery_state', JSON.stringify(appState));
        }
    } else {
        currentPenaltyDay = dayIndex;
        let penaltyAmount = 69000;
        if (timePassedMs > (DAY_MS + GRACE_PERIOD_MS)) {
            penaltyAmount = 89000;
        }
        showPenaltyModal(penaltyAmount);
    }
};

window.approveTask = function(dayIndex) {
    if(!isAdminMode) return;
    const tData = appState.tasks[dayIndex];
    
    tData.status = tData.isLateSubmission ? 'completed-late' : 'completed';
    tData.adminNote = ""; 
    alert(`Đã CHỐT SỔ (Pass) Bài ${dayIndex}!`);
    saveStateToCloud();
    if(!auth) localStorage.setItem('mastery_state', JSON.stringify(appState));
};

window.rejectTask = function(dayIndex) {
    if(!isAdminMode) return;
    const note = prompt(`Nhập Ghi chú TỪ CHỐI bài ${dayIndex} để học viên sửa lại:`);
    if(note !== null && note.trim() !== "") {
        appState.tasks[dayIndex].status = 'rejected';
        appState.tasks[dayIndex].adminNote = note;
        saveStateToCloud();
        if(!auth) localStorage.setItem('mastery_state', JSON.stringify(appState));
    }
};

window.hardReset = function() {
    alert("Dữ liệu giờ nằm trên mây, không hỗ trợ xóa rác local nữa, hãy xóa Document trên Firebase!");
}

let checkInterval;
function showPenaltyModal(amount) {
    const txId = 'MST' + Math.floor(Math.random() * 100000); 
    document.getElementById('penaltyMessage').innerText = `Thiếu trách nhiệm! Vui lòng nộp phạt ${amount/1000}k để tiếp tục nộp báo cáo. Trễ trên 3 tiếng phạt 89k.`;
    document.getElementById('penaltyQR').src = `https://img.vietqr.io/image/MB-0819497830-compact.png?amount=${amount}&addInfo=${txId}&accountName=PHAN+DUC+TRUNG`;
    document.getElementById('penaltyOverlay').classList.remove('hidden');
    
    if (checkInterval) clearInterval(checkInterval);
    document.querySelector('.penalty-actions .btn-primary').innerHTML = `🔄 Đang dò sổ phụ MB Bank (Mã: ${txId})...`;

    checkInterval = setInterval(() => {
        fetch('https://script.google.com/macros/s/AKfycbxSrTTMpEpqcBRCqf6s3EqN1kCsVwK9KNrU1ZU9WzSUFOvWME1E8B--VXQjlFfQ7j6oCQ/exec?check_tx=' + txId)
           .then(res => res.json())
           .then(data => {
               if (data.status === 'paid') {
                   alert("✅ Ting Ting! Bank đã nhận tiền phạt. Báo cáo của bạn được gửi đi!");
                   unlockPenaltyLesson();
                   clearInterval(checkInterval);
               }
           }).catch(e => {});
    }, 3000);
}

window.begForUnlock = function() {
    const adminCode = prompt("📡 [Yêu cầu Ân Xá]\n(DÀNH CHO ADMIN): Nhập mật khẩu để mở khóa tay:");
    if (adminCode === 'mastery') {
        alert("✅ Mật khẩu Admin chính xác! Đã duyệt nộp trễ.");
        unlockPenaltyLesson();
        if(checkInterval) clearInterval(checkInterval);
    }
};

function unlockPenaltyLesson() {
    document.getElementById('penaltyOverlay').classList.add('hidden');
    appState.tasks[currentPenaltyDay].status = 'completed-late';
    appState.tasks[currentPenaltyDay].isLateSubmission = true; 
    
    if (currentPenaltyDay < totalTasks && (!appState.tasks[currentPenaltyDay + 1] || appState.tasks[currentPenaltyDay + 1].status === 'locked')) {
         appState.tasks[currentPenaltyDay + 1] = { status: 'pending', startTime: Date.now() };
    }
    currentPenaltyDay = null;
    saveStateToCloud();
}

window.toggleTask = function(element) {
    const taskItem = element.closest('.task-item');
    if (taskItem.classList.contains('locked')) return;
    if (taskItem.classList.contains('locked-waiting')) {
        alert("Chưa đến giờ! Bài tập này chỉ được mở khóa 4 tiếng trước Deadline. Hãy kiên nhẫn!");
        return;
    }
    taskItem.querySelector('.task-details').classList.toggle('open');
    taskItem.classList.toggle('open');
};

function renderState() {
    const btn = document.getElementById('joinButton');
    if (btn) {
       if (appState.isJoined) { btn.classList.add('hidden'); document.getElementById('statusBadge').classList.remove('hidden'); }
    }
    
    const adminBtn = document.getElementById('adminToggleBtn');
    if(adminBtn) adminBtn.onclick = window.toggleAdminMode;
    
    let completedCount = 0;
    
    for(let i=1; i<=totalTasks; i++) {
        const tData = appState.tasks[i];
        const tDOM = document.getElementById(`task-day-${i}`);
        if(!tDOM) continue;
        
        tDOM.className = 'task-item'; 
        const iconDiv = tDOM.querySelector('.task-summary-left');
        const input = tDOM.querySelector('textarea, input');
        const actionArea = (input ? input.parentElement : null) || tDOM.querySelector('.task-actions') || tDOM;
        const submitBtn = tDOM.querySelector('button[onclick^="submitTask"]');
        
        const existingPanel = tDOM.querySelector('.admin-grading-panel');
        if(existingPanel) existingPanel.remove();
        const existingNotice = tDOM.querySelector('.rejection-notice');
        if(existingNotice) existingNotice.remove();
        
        // Logic Hiding Titles & Lock Mechanics
        let realTitle = tDOM.querySelector('.task-title').getAttribute('data-original-title');
        if(!realTitle) {
            // Backup for Day 1 and 2
            realTitle = tDOM.querySelector('h4').innerText;
            tDOM.querySelector('.task-title').setAttribute('data-original-title', realTitle);
        }

        if (!tData || tData.status === 'locked') {
            tDOM.classList.add('locked');
            tDOM.querySelector('.task-details').classList.remove('open');
            iconDiv.innerHTML = `<svg class="lock-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>
            <span class="task-badge locked-badge">Ngày ${i}</span> <span class="task-status-text locked-text">Khóa chặn</span> <h4 class="task-title locked-title" style="color:var(--text-muted);">??? Ẩn số ???</h4>`;
        } 
        else if (tData.status === 'pending' || tData.status === 'rejected') {
            const timePassedMs = Date.now() - tData.startTime;
            const isWaiting = (tData.status === 'pending') && (timePassedMs < UNLOCK_THRESHOLD_MS);

            if (isWaiting && i > 3) { // Cho phép Ngày 1, 2, 3 được mở khóa NGAY LẬP TỨC để học viên không bị dậm chân tại chỗ. Từ Ngày 4 trở đi mới áp dụng luật mở sớm 4 tiếng trước deadline.
                tDOM.classList.add('locked');
                tDOM.classList.add('locked-waiting');
                tDOM.querySelector('.task-details').classList.remove('open');
                iconDiv.innerHTML = `<svg class="lock-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>
                <span class="task-badge" style="background:var(--primary);color:#fff;">Ngày ${i}</span> <span class="task-status-text" style="color:var(--primary);">Đang Chờ Giờ G</span> <h4 class="task-title locked-title" style="color:var(--primary);">??? Ẩn số ???</h4>`;
            } else {
                tDOM.classList.remove('locked');
                tDOM.classList.remove('locked-waiting');
                tDOM.classList.add('active-task');
                
                iconDiv.innerHTML = `<svg class="check-icon pending" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
                <span class="task-badge">Ngày ${i}</span> <span class="task-status-text pending-text">${tData.status === 'rejected' ? 'Làm Lại' : 'Đang Mở'}</span> <h4 class="task-title" style="color:#fff;">${realTitle}</h4>`;
                
                if(input) {
                    input.disabled = false;
                    if(tData.submissionLink) input.value = tData.submissionLink;
                }
                if(submitBtn) { submitBtn.style.display = 'block'; submitBtn.disabled = false; submitBtn.innerText = tData.status === 'rejected' ? 'Nộp Lại Đợi Duyệt' : 'Nộp Báo Cáo'; submitBtn.className = 'btn-submit'; }
            }
            
            if (tData.status === 'rejected') {
                const notice = document.createElement('div');
                notice.className = 'rejection-notice';
                notice.style.color = '#ef4444';
                notice.style.padding = '8px';
                notice.style.background = '#fee2e2';
                notice.style.borderRadius = '6px';
                notice.style.marginBottom = '12px';
                notice.innerHTML = `<strong>❌ Bị Admin Trả Về Yêu Cầu Sửa:</strong> &ldquo;${tData.adminNote}&rdquo;`;
                actionArea.prepend(notice);
            }
        }
        else if (tData.status.startsWith('completed')) {
            tDOM.classList.add('completed');
            completedCount++;
            tDOM.querySelector('.task-details').classList.remove('open'); 
            const isLate = tData.status === 'completed-late';
            
            iconDiv.innerHTML = `<svg class="check-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"></polyline></svg>
            <span class="task-badge">Ngày ${i}</span> <span class="task-status-text ${isLate ? 'completed-late-text' : 'completed-text'}">${isLate ? 'Nộp trễ/Đã Nộp Phạt' : 'Xuất Sắc'}</span> <h4 class="task-title" style="color:#fff;">${realTitle}</h4>`;
            
            if(input) { input.disabled = true; input.value = tData.submissionLink || 'Đã nộp'; }
            if(submitBtn) { submitBtn.style.display = 'block'; submitBtn.disabled = true; submitBtn.innerText = 'Đã chốt sổ'; submitBtn.className = 'btn-submitted'; }
            if(isLate && submitBtn) submitBtn.className = 'btn-submitted-late';
        }
        
    // Bỏ đoạn render Admin inline cũ ở đây vì đã có trang tổng quan
    // function window.approveTask và rejectTask cho form inline cữ cũng không cần gọi tại thẻ tDOM nữa.
    }
    
    document.getElementById('progressText').innerText = `${completedCount}/${totalTasks} hoàn thành`;
    document.getElementById('progressBar').style.width = `${Math.round((completedCount/totalTasks)*100)}%`;
}

function updateTimersUI() {
    if (!appState.isJoined) return;
    for(let i=1; i<=totalTasks; i++) {
        const tData = appState.tasks[i];
        if (tData && (tData.status === 'pending' || tData.status === 'rejected')) {
            const ui = document.getElementById(`timer-day-${i}`);
            if (ui) {
                ui.classList.remove('hidden');
                const passed = Date.now() - tData.startTime;
                
                if (passed < UNLOCK_THRESHOLD_MS && i > 3) {
                    ui.classList.remove('expired');
                    let s = Math.floor((UNLOCK_THRESHOLD_MS - passed) / 1000);
                    let h = Math.floor(s/3600); s%=3600; let m = Math.floor(s/60); s%=60;
                    ui.innerHTML = `🔒 Đang đếm ngược mở khóa: <strong>${h}h ${m}m ${s}s</strong>`;
                }
                else if (passed < DAY_MS) {
                    ui.classList.remove('expired');
                    let s = Math.floor((DAY_MS - passed) / 1000);
                    let h = Math.floor(s/3600); s%=3600; let m = Math.floor(s/60); s%=60;
                    ui.innerHTML = `⏳ Thời gian nộp bài còn lại: <strong>${h}:${m}:${s}</strong>`;
                } else if (passed >= DAY_MS && passed <= DAY_MS + GRACE_PERIOD_MS) {
                    ui.classList.add('expired');
                    ui.innerHTML = `⚠️ Quá hạn! Phạt 69k.`;
                } else {
                    ui.classList.add('expired');
                    ui.innerHTML = `🔥 Phạt nặng 89k.`;
                }
            }
        }
    }
}
