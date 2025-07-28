import { marked } from 'marked';
import DOMPurify from 'dompurify';

class PollSystem {
    constructor() {
        this.room = new WebsimSocket();
        this.currentUser = null;
        this.creator = null;
        this.project = null;
        this.polls = [];
        this.comments = [];
        this.selectedVotes = {};
        
        this.init();
    }

    async init() {
        try {
            // Get user and project info
            this.currentUser = await window.websim.getCurrentUser();
            this.creator = await window.websim.getCreatedBy();
            this.project = await window.websim.getCurrentProject();

            // Show poll creator only for page creator
            if (this.currentUser && this.creator && this.currentUser.id === this.creator.id) {
                document.getElementById('poll-creator').style.display = 'block';
            }

            // Set up event listeners
            this.setupEventListeners();

            // Load initial data
            await this.loadPolls();
            await this.loadComments();

            // Set up real-time updates
            this.setupRealtimeUpdates();

        } catch (error) {
            console.error('Initialization error:', error);
            this.showError('Failed to initialize poll system');
        }
    }

    setupEventListeners() {
        // Create poll form
        document.getElementById('create-poll-form').addEventListener('submit', (e) => {
            e.preventDefault();
            this.createPoll();
        });

        // Add option button
        document.getElementById('add-option-btn').addEventListener('click', () => {
            this.addPollOption();
        });

        // DateTime picker
        document.getElementById('datetime-display').addEventListener('click', () => {
            this.openDateTimePicker();
        });

        // Refresh comments button
        document.getElementById('refresh-comments').addEventListener('click', () => {
            this.loadComments();
        });

        // Listen for new comments
        window.websim.addEventListener('comment:created', (data) => {
            this.handleNewComment(data.comment);
        });
    }

    setupRealtimeUpdates() {
        // Subscribe to poll updates
        this.room.collection('poll').subscribe((polls) => {
            this.polls = polls.reverse(); // Newest first
            this.renderPolls();
        });
    }

    async createPoll() {
        const question = document.getElementById('poll-question').value;
        const endDate = document.getElementById('poll-end-date').value;
        
        if (!endDate) {
            alert('Please select an end date and time');
            return;
        }
        
        // Collect options (only non-empty ones)
        const options = [];
        const letters = ['A', 'B', 'C', 'D', 'E', 'F'];
        
        for (let i = 0; i < letters.length; i++) {
            const value = document.getElementById(`option-${letters[i].toLowerCase()}`).value.trim();
            if (value) {
                options.push({ letter: letters[i], text: value });
            }
        }

        if (options.length < 2) {
            alert('Please provide at least 2 options');
            return;
        }

        try {
            // Create poll in database
            const poll = await this.room.collection('poll').create({
                question: question,
                options: options,
                end_date: endDate,
                start_date: new Date().toISOString(),
                active: true
            });

            // Post poll as comment
            await this.postPollComment(poll);

            // Reset form
            document.getElementById('create-poll-form').reset();
            document.getElementById('datetime-display').textContent = 'Select end date and time';
            document.getElementById('datetime-display').classList.remove('selected');
            
            // Hide extra options and reset add button
            const letters = ['C', 'D', 'E', 'F'];
            letters.forEach(letter => {
                const optionEl = document.querySelector(`[data-letter="${letter}"]`);
                if (optionEl) {
                    optionEl.style.display = 'none';
                }
            });
            
            const addButton = document.getElementById('add-option-btn');
            addButton.disabled = false;
            addButton.textContent = '+ Add Option';
            
            this.showSuccess('Poll created successfully!');
        } catch (error) {
            console.error('Error creating poll:', error);
            this.showError('Failed to create poll');
        }
    }

    async postPollComment(poll) {
        const optionsText = poll.options.map(opt => `${opt.letter}: ${opt.text}`).join('\n');
        const endDate = new Date(poll.end_date).toLocaleString();
        
        const commentText = `📊 **POLL: ${poll.question}**

${optionsText}

**Ends:** ${endDate}
**Poll ID:** ${poll.id}

*Vote by commenting: (${poll.id}):A, (${poll.id}):B, etc.*`;

        await window.websim.postComment({
            content: commentText
        });
    }

    async loadPolls() {
        try {
            this.polls = this.room.collection('poll').getList().reverse();
            this.renderPolls();
        } catch (error) {
            console.error('Error loading polls:', error);
            this.showError('Failed to load polls');
        }
    }

    async loadComments() {
        try {
            const response = await fetch(`/api/v1/projects/${this.project.id}/comments?first=50`);
            const data = await response.json();
            
            this.comments = data.comments.data.map(item => item.comment);
            this.renderComments();
        } catch (error) {
            console.error('Error loading comments:', error);
            this.showError('Failed to load comments');
        }
    }

    renderPolls() {
        const container = document.getElementById('polls-container');
        
        if (this.polls.length === 0) {
            container.innerHTML = '<div class="loading">No polls yet. Create one above!</div>';
            return;
        }

        container.innerHTML = '';
        
        this.polls.forEach(poll => {
            const pollCard = this.createPollCard(poll);
            container.appendChild(pollCard);
        });
    }

    createPollCard(poll) {
        const card = document.createElement('div');
        card.className = 'poll-card animate-in';
        
        const isActive = new Date() < new Date(poll.end_date);
        const votes = this.calculateVotes(poll);
        const totalVotes = Object.values(votes).reduce((sum, count) => sum + count, 0);
        
        card.innerHTML = `
            <div class="poll-header">
                <div>
                    <div class="poll-title">${this.escapeHtml(poll.question)}</div>
                    <div class="poll-meta">
                        Created by @${poll.username} • 
                        Ends: ${new Date(poll.end_date).toLocaleString()} • 
                        ${totalVotes} votes
                    </div>
                </div>
                <div class="poll-status ${isActive ? 'active' : 'ended'}">
                    ${isActive ? 'Active' : 'Ended'}
                </div>
            </div>
            
            <div class="poll-options">
                ${poll.options.map(option => {
                    const voteCount = votes[option.letter] || 0;
                    const percentage = totalVotes > 0 ? (voteCount / totalVotes) * 100 : 0;
                    const isSelected = this.selectedVotes[poll.id] === option.letter;
                    
                    return `
                        <div class="poll-option ${isSelected ? 'selected' : ''}" 
                             onclick="${isActive ? `pollSystem.selectVote('${poll.id}', '${option.letter}')` : ''}">
                            <div class="vote-bar" style="width: ${percentage}%"></div>
                            <div class="option-letter">${option.letter}</div>
                            <div class="option-text">${this.escapeHtml(option.text)}</div>
                            <div class="option-votes">${voteCount} (${percentage.toFixed(1)}%)</div>
                        </div>
                    `;
                }).join('')}
            </div>
            
            ${isActive ? `
                <div class="vote-instruction">
                    <strong>How to vote:</strong> Comment with <strong>(${poll.id}):${this.selectedVotes[poll.id] || 'A'}</strong> to cast your vote!
                </div>
            ` : ''}
        `;
        
        return card;
    }

    calculateVotes(poll) {
        const votes = {};
        const userVotes = {}; // Track latest vote per user
        
        // Initialize vote counts
        poll.options.forEach(option => {
            votes[option.letter] = 0;
        });

        // Parse comments for votes
        this.comments.forEach(comment => {
            const voteMatch = this.parseVoteComment(comment.raw_content || comment.content);
            if (voteMatch && voteMatch.pollId === poll.id) {
                const commentDate = new Date(comment.created_at);
                const pollStart = new Date(poll.start_date);
                const pollEnd = new Date(poll.end_date);
                
                // Check if vote is within poll period
                if (commentDate >= pollStart && commentDate <= pollEnd) {
                    // Store latest vote for this user
                    if (!userVotes[comment.author.id] || 
                        new Date(userVotes[comment.author.id].date) < commentDate) {
                        userVotes[comment.author.id] = {
                            choice: voteMatch.choice,
                            date: comment.created_at
                        };
                    }
                }
            }
        });

        // Count latest votes
        Object.values(userVotes).forEach(vote => {
            if (votes.hasOwnProperty(vote.choice)) {
                votes[vote.choice]++;
            }
        });

        return votes;
    }

    parseVoteComment(content) {
        if (!content) return null;
        
        // Extract text content if it's an object
        let text = content;
        if (typeof content === 'object') {
            text = this.extractTextFromContent(content);
        }
        
        // Look for pattern (POLLID):CHOICE
        const match = text.match(/\(([^)]+)\):([A-F])/i);
        if (match) {
            return {
                pollId: match[1],
                choice: match[2].toUpperCase()
            };
        }
        
        return null;
    }

    extractTextFromContent(content) {
        if (typeof content === 'string') return content;
        if (!content || !content.content) return '';
        
        let text = '';
        const traverse = (node) => {
            if (node.type === 'text') {
                text += node.text;
            } else if (node.content) {
                node.content.forEach(traverse);
            }
        };
        
        if (Array.isArray(content.content)) {
            content.content.forEach(traverse);
        }
        
        return text;
    }

    selectVote(pollId, choice) {
        this.selectedVotes[pollId] = choice;
        this.renderPolls(); // Re-render to show selection
        
        // Auto-post the vote comment
        this.postVote(pollId, choice);
    }

    async postVote(pollId, choice) {
        try {
            await window.websim.postComment({
                content: `(${pollId}):${choice}`
            });
        } catch (error) {
            console.error('Error posting vote:', error);
            this.showError('Failed to post vote');
        }
    }

    renderComments() {
        const container = document.getElementById('comments-container');
        
        if (this.comments.length === 0) {
            container.innerHTML = '<div class="loading">No comments yet.</div>';
            return;
        }

        container.innerHTML = '';
        
        // Show recent comments first
        const recentComments = [...this.comments].reverse().slice(0, 20);
        
        recentComments.forEach(comment => {
            const commentEl = this.createCommentElement(comment);
            container.appendChild(commentEl);
        });
    }

    createCommentElement(comment) {
        const div = document.createElement('div');
        const isVote = this.parseVoteComment(comment.raw_content || comment.content);
        
        div.className = `comment ${isVote ? 'vote-comment' : ''}`;
        
        let contentHtml = '';
        if (comment.raw_content) {
            contentHtml = DOMPurify.sanitize(marked.parse(comment.raw_content));
        } else if (typeof comment.content === 'string') {
            contentHtml = this.escapeHtml(comment.content);
        } else {
            contentHtml = this.escapeHtml(this.extractTextFromContent(comment.content));
        }
        
        div.innerHTML = `
            <div class="comment-header">
                <img src="https://images.websim.com/avatar/${comment.author.username}" 
                     alt="${comment.author.username}" class="comment-avatar">
                <span class="comment-author">@${comment.author.username}</span>
                <span class="comment-time">${new Date(comment.created_at).toLocaleString()}</span>
                ${isVote ? '<span style="margin-left: 10px; color: #0ea5e9; font-weight: bold;">🗳️ VOTE</span>' : ''}
            </div>
            <div class="comment-content">${contentHtml}</div>
        `;
        
        return div;
    }

    handleNewComment(comment) {
        this.comments.unshift(comment);
        this.renderComments();
        this.renderPolls(); // Update vote counts
    }

    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    showError(message) {
        const container = document.getElementById('polls-container');
        const error = document.createElement('div');
        error.className = 'error';
        error.textContent = message;
        container.insertBefore(error, container.firstChild);
        
        setTimeout(() => error.remove(), 5000);
    }

    showSuccess(message) {
        const container = document.getElementById('polls-container');
        const success = document.createElement('div');
        success.style.cssText = `
            background: #f0fdf4;
            border: 2px solid #bbf7d0;
            color: #166534;
            padding: 15px;
            border-radius: 10px;
            margin-bottom: 20px;
        `;
        success.textContent = message;
        container.insertBefore(success, container.firstChild);
        
        setTimeout(() => success.remove(), 5000);
    }

    addPollOption() {
        const letters = ['C', 'D', 'E', 'F'];
        const addButton = document.getElementById('add-option-btn');
        
        for (let letter of letters) {
            const optionEl = document.querySelector(`[data-letter="${letter}"]`);
            if (optionEl && optionEl.style.display === 'none') {
                optionEl.style.display = 'block';
                optionEl.classList.add('animate-in');
                
                // Disable button if we've reached the maximum
                if (letter === 'F') {
                    addButton.disabled = true;
                    addButton.textContent = 'Maximum options reached';
                }
                break;
            }
        }
    }

    openDateTimePicker() {
        const input = document.getElementById('poll-end-date');
        const button = document.getElementById('datetime-display');
        
        // Set minimum date to current time
        const now = new Date();
        const minDateTime = new Date(now.getTime() + 5 * 60000); // 5 minutes from now
        input.min = minDateTime.toISOString().slice(0, 16);
        
        // If no value set, default to 1 hour from now
        if (!input.value) {
            const defaultEnd = new Date(now.getTime() + 60 * 60000); // 1 hour from now
            input.value = defaultEnd.toISOString().slice(0, 16);
        }
        
        // Show the input and trigger click
        input.style.display = 'block';
        input.style.position = 'absolute';
        input.style.top = button.offsetTop + 'px';
        input.style.left = button.offsetLeft + 'px';
        input.style.width = button.offsetWidth + 'px';
        input.style.height = button.offsetHeight + 'px';
        input.style.opacity = '0';
        input.style.zIndex = '1000';
        input.focus();
        input.click();
        
        // Listen for changes
        const handleChange = () => {
            if (input.value) {
                const selectedDate = new Date(input.value);
                button.textContent = selectedDate.toLocaleString();
                button.classList.add('selected');
            }
            input.style.display = 'none';
            input.removeEventListener('change', handleChange);
            input.removeEventListener('blur', handleBlur);
        };
        
        const handleBlur = (e) => {
            // Small delay to allow change event to fire first
            setTimeout(() => {
                if (input.value) {
                    const selectedDate = new Date(input.value);
                    button.textContent = selectedDate.toLocaleString();
                    button.classList.add('selected');
                }
                input.style.display = 'none';
                input.removeEventListener('change', handleChange);
                input.removeEventListener('blur', handleBlur);
            }, 100);
        };
        
        input.addEventListener('change', handleChange);
        input.addEventListener('blur', handleBlur);
    }
}

// Initialize the poll system
const pollSystem = new PollSystem();

// Make it globally available for onclick handlers
window.pollSystem = pollSystem;