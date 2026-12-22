import { StatusBar } from 'expo-status-bar';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { makeRedirectUri } from 'expo-auth-session';
import * as WebBrowser from 'expo-web-browser';
import {
  ActivityIndicator,
  Animated,
  Linking,
  PanResponder,
  Platform,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import {
  findNearbyRestaurants,
  getDirectionsUrl,
  type Restaurant,
} from './src/services/places';
import { isSupabaseConfigured, supabase } from './src/services/supabase';

WebBrowser.maybeCompleteAuthSession();

const authRedirectUri = makeRedirectUri({
  scheme: 'restaurantmatcher',
  path: 'auth/callback',
});

type Page = 'discover' | 'group' | 'settings';
type VoteChoice = 'yes' | 'no';
type DinnerGroup = { id: string; name: string; invite_code: string };

const radiiKm = [2, 5, 10, 25];
const colors = {
  light: {
    background: '#F7F5F0',
    surface: '#FFFFFF',
    text: '#20251F',
    muted: '#777C74',
    border: '#E8E6DF',
    accent: '#E56D4A',
    accentSoft: '#FCEAE4',
    green: '#357A56',
    greenSoft: '#E4F1E9',
    input: '#F5F4EF',
  },
  dark: {
    background: '#171B18',
    surface: '#232924',
    text: '#F4F3EC',
    muted: '#A0A89F',
    border: '#39413A',
    accent: '#F08A69',
    accentSoft: '#442F29',
    green: '#91D5A9',
    greenSoft: '#293D31',
    input: '#2D342E',
  },
};

export default function App() {
  const [darkMode, setDarkMode] = useState(false);
  const theme = darkMode ? colors.dark : colors.light;
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [page, setPage] = useState<Page>('discover');
  const [radiusKm, setRadiusKm] = useState(10);
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [restaurantIndex, setRestaurantIndex] = useState(0);
  const [loadingRestaurants, setLoadingRestaurants] = useState(true);
  const [loadingAction, setLoadingAction] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [feedback, setFeedback] = useState('');
  const [session, setSession] = useState<Session | null>(null);
  const [group, setGroup] = useState<DinnerGroup | null>(null);
  const [memberCount, setMemberCount] = useState(0);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [signingUp, setSigningUp] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [finished, setFinished] = useState(false);
  const [yesVotes, setYesVotes] = useState<number | null>(null);
  const pan = useRef(new Animated.ValueXY()).current;
  const currentRestaurant = restaurants[restaurantIndex];

  const refreshRestaurants = useCallback(async () => {
    setLoadingRestaurants(true);
    setErrorMessage('');
    setFeedback('');
    setFinished(false);
    setYesVotes(null);
    try {
      const nearby = await findNearbyRestaurants(radiusKm);
      setRestaurants(nearby);
      setRestaurantIndex(0);
      if (nearby.length === 0) {
        setErrorMessage('No restaurants found within this distance. Try a wider search.');
      }
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Could not load nearby restaurants.',
      );
      setRestaurants([]);
    } finally {
      setLoadingRestaurants(false);
    }
  }, [radiusKm]);

  const loadGroup = useCallback(async (userId: string) => {
    if (!supabase) return;
    const { data: membership, error: membershipError } = await supabase
      .from('group_members')
      .select('group_id')
      .eq('user_id', userId)
      .limit(1)
      .maybeSingle();

    if (membershipError) {
      setErrorMessage(membershipError.message);
      return;
    }
    if (!membership) {
      setGroup(null);
      setMemberCount(0);
      return;
    }

    const { data: dinnerGroup, error: groupError } = await supabase
      .from('dinner_groups')
      .select('id,name,invite_code')
      .eq('id', membership.group_id)
      .single();
    if (groupError) {
      setErrorMessage(groupError.message);
      return;
    }
    setGroup(dinnerGroup);
    const { count, error: membersError } = await supabase
      .from('group_members')
      .select('user_id', { count: 'exact', head: true })
      .eq('group_id', dinnerGroup.id);
    if (membersError) {
      setErrorMessage(membersError.message);
      return;
    }
    setMemberCount(count || 0);
  }, []);

  useEffect(() => {
    void refreshRestaurants();
  }, [refreshRestaurants]);

  useEffect(() => {
    let active = true;
    if (!supabase) return;

    void supabase.auth.getSession().then(({ data, error }) => {
      if (!active) return;
      if (error) setErrorMessage(error.message);
      setSession(data.session);
      if (data.session) void loadGroup(data.session.user.id);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!active) return;
      setSession(nextSession);
      if (nextSession) {
        setTimeout(() => {
          if (active) void loadGroup(nextSession.user.id);
        }, 0);
      } else {
        setGroup(null);
        setMemberCount(0);
      }
    });

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, [loadGroup]);

  useEffect(() => {
    let active = true;
    void AsyncStorage.getItem('restaurant-matcher-theme')
      .then((saved) => {
        if (active && saved) setDarkMode(saved === 'dark');
      })
      .catch((error: unknown) => {
        if (active) {
          setErrorMessage(
            error instanceof Error ? error.message : 'Could not load your appearance settings.',
          );
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const vote = useCallback(
    async (choice: VoteChoice) => {
      if (!currentRestaurant || loadingAction) return;
      setFeedback('');
      setErrorMessage('');
      if (session && group && supabase) {
        setLoadingAction(true);
        const { error } = await supabase.from('votes').upsert(
          {
            group_id: group.id,
            place_id: currentRestaurant.id,
            place_name: currentRestaurant.name,
            user_id: session.user.id,
            choice,
          },
          { onConflict: 'group_id,place_id,user_id' },
        );
        if (error) {
          setErrorMessage(error.message);
          setLoadingAction(false);
          return;
        }
        if (choice === 'yes') {
          const { count, error: tallyError } = await supabase
            .from('votes')
            .select('user_id', { count: 'exact', head: true })
            .eq('group_id', group.id)
            .eq('place_id', currentRestaurant.id)
            .eq('choice', 'yes');
          if (tallyError) {
            setErrorMessage(tallyError.message);
            setLoadingAction(false);
            return;
          }
          setYesVotes(count || 0);
          setFeedback(`${count || 0} of ${memberCount} group members like this place.`);
        } else {
          setFeedback('Your pass was shared with the group.');
        }
        setLoadingAction(false);
      } else {
        setFeedback(
          session
            ? 'Start or join a group to share your vote.'
            : 'Sign in and join a group to share your vote.',
        );
        setYesVotes(null);
      }

      if (restaurantIndex + 1 >= restaurants.length) {
        setFinished(true);
      } else {
        setRestaurantIndex((index) => index + 1);
      }
    },
    [currentRestaurant, group, loadingAction, memberCount, restaurantIndex, restaurants.length, session],
  );

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_event, gesture) => Math.abs(gesture.dx) > 8,
        onPanResponderMove: Animated.event([null, { dx: pan.x, dy: pan.y }], {
          useNativeDriver: false,
        }),
        onPanResponderRelease: (_event, gesture) => {
          if (gesture.dx < -100) {
            Animated.timing(pan, {
              toValue: { x: -500, y: gesture.dy },
              duration: 160,
              useNativeDriver: true,
            }).start(() => {
              pan.setValue({ x: 0, y: 0 });
              void vote('yes');
            });
          } else if (gesture.dx > 100) {
            Animated.timing(pan, {
              toValue: { x: 500, y: gesture.dy },
              duration: 160,
              useNativeDriver: true,
            }).start(() => {
              pan.setValue({ x: 0, y: 0 });
              void vote('no');
            });
          } else {
            Animated.spring(pan, {
              toValue: { x: 0, y: 0 },
              useNativeDriver: true,
            }).start();
          }
        },
      }),
    [pan, vote],
  );

  const toggleTheme = async () => {
    const nextMode = !darkMode;
    setDarkMode(nextMode);
    try {
      await AsyncStorage.setItem('restaurant-matcher-theme', nextMode ? 'dark' : 'light');
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Could not save your appearance setting.',
      );
    }
  };

  const authenticate = async () => {
    if (!supabase) {
      setErrorMessage('Add your Supabase URL and anon key to enable accounts.');
      return;
    }
    if (!email.trim() || password.length < 6) {
      setErrorMessage('Enter an email and a password with at least 6 characters.');
      return;
    }
    setLoadingAction(true);
    setErrorMessage('');
    const result = signingUp
      ? await supabase.auth.signUp({ email: email.trim(), password })
      : await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setLoadingAction(false);
    if (result.error) {
      setErrorMessage(result.error.message);
    } else if (signingUp && !result.data.session) {
      setFeedback('Check your email to confirm your account, then sign in.');
    } else {
      setPassword('');
      setFeedback(signingUp ? 'Your account is ready.' : 'Welcome back!');
    }
  };

  const signInWithGoogle = async () => {
    if (!supabase) {
      setErrorMessage('Add your Supabase URL and anon key to enable accounts.');
      return;
    }

    setLoadingAction(true);
    setErrorMessage('');
    setFeedback('');
    try {
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: authRedirectUri,
          skipBrowserRedirect: true,
        },
      });
      if (error) throw error;
      if (!data.url) throw new Error('Supabase did not return a Google sign-in URL.');

      const result = await WebBrowser.openAuthSessionAsync(data.url, authRedirectUri);
      if (result.type !== 'success') return;

      const callback = new URL(result.url);
      const callbackError =
        callback.searchParams.get('error_description') || callback.searchParams.get('error');
      if (callbackError) throw new Error(callbackError);

      const code = callback.searchParams.get('code');
      if (!code) throw new Error('Google sign-in did not return an authorization code.');

      const { error: sessionError } = await supabase.auth.exchangeCodeForSession(code);
      if (sessionError) throw sessionError;
      setFeedback('Signed in with Google.');
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Google sign-in failed.');
    } finally {
      setLoadingAction(false);
    }
  };

  const createGroup = async () => {
    if (!supabase || !session) {
      setErrorMessage('Sign in before creating a group.');
      return;
    }
    if (!groupName.trim()) {
      setErrorMessage('Give your dinner group a name first.');
      return;
    }
    setLoadingAction(true);
    const { error } = await supabase.rpc('create_dinner_group', {
      group_name: groupName.trim(),
    });
    setLoadingAction(false);
    if (error) {
      setErrorMessage(error.message);
      return;
    }
    setGroupName('');
    setFeedback('Your group is ready. Share its invite code with your crew.');
    await loadGroup(session.user.id);
  };

  const joinGroup = async () => {
    if (!supabase || !session) {
      setErrorMessage('Sign in before joining a group.');
      return;
    }
    if (!inviteCode.trim()) {
      setErrorMessage('Enter the invite code you received.');
      return;
    }
    setLoadingAction(true);
    const { error } = await supabase.rpc('join_dinner_group', {
      invite_code_input: inviteCode.trim().toUpperCase(),
    });
    setLoadingAction(false);
    if (error) {
      setErrorMessage(error.message);
      return;
    }
    setInviteCode('');
    setFeedback('You joined the group. Let the voting begin!');
    await loadGroup(session.user.id);
  };

  const signOut = async () => {
    if (!supabase) return;
    const { error } = await supabase.auth.signOut();
    if (error) setErrorMessage(error.message);
  };

  const shareInvite = async () => {
    if (!group) return;
    try {
      await Share.share({
        message: `Join my dinner group "${group.name}" in Restaurant Matcher. Use invite code ${group.invite_code} to vote on where we eat!`,
      });
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Could not share the invite code.');
    }
  };

  const openDirections = async () => {
    if (!currentRestaurant) return;
    const url = getDirectionsUrl(currentRestaurant);
    if (!(await Linking.canOpenURL(url))) {
      setErrorMessage('Could not open Google Maps on this device.');
      return;
    }
    await Linking.openURL(url);
  };

  const stylesForCard = useMemo(() => {
    const rotate = pan.x.interpolate({
      inputRange: [-220, 0, 220],
      outputRange: ['-11deg', '0deg', '11deg'],
    });
    return {
      transform: [...pan.getTranslateTransform(), { rotate }],
      yesStamp: {
        opacity: pan.x.interpolate({
          inputRange: [-110, 0, 110],
          outputRange: [1, 0, 0],
          extrapolate: 'clamp',
        }),
      },
      noStamp: {
        opacity: pan.x.interpolate({
          inputRange: [-110, 0, 110],
          outputRange: [0, 0, 1],
          extrapolate: 'clamp',
        }),
      },
    };
  }, [pan]);

  return (
    <View style={styles.screen}>
      <StatusBar style={darkMode ? 'light' : 'dark'} />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.header}>
          <View>
            <Text style={styles.brand}>THE RESTAURANT MATCHER</Text>
            <Text style={styles.subtitle}>Less debating. More eating.</Text>
          </View>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Open account and settings"
            onPress={() => setPage('settings')}
            style={styles.avatar}
          >
            <Text style={styles.avatarText}>{session ? '☺' : '＋'}</Text>
          </TouchableOpacity>
        </View>

        {(errorMessage || feedback) && (
          <View style={[styles.notice, errorMessage ? styles.errorNotice : styles.successNotice]}>
            <Text style={errorMessage ? styles.errorText : styles.successText}>
              {errorMessage || feedback}
            </Text>
            <TouchableOpacity
              accessibilityRole="button"
              onPress={() => {
                setErrorMessage('');
                setFeedback('');
              }}
            >
              <Text style={styles.dismiss}>×</Text>
            </TouchableOpacity>
          </View>
        )}

        {page === 'discover' && (
          <View>
            <View style={styles.intro}>
              <Text style={styles.eyebrow}>YOUR NEXT GREAT MEAL</Text>
              <Text style={styles.title}>Where should{'\n'}we eat?</Text>
              <Text style={styles.bodyText}>
                Swipe left to say yes. Swipe right to pass.
              </Text>
            </View>

            <View style={styles.distanceHeader}>
              <Text style={styles.sectionTitle}>Nearby restaurants</Text>
              <TouchableOpacity
                accessibilityRole="button"
                onPress={() => void refreshRestaurants()}
                style={styles.refreshButton}
              >
                <Text style={styles.refreshText}>↻ Refresh</Text>
              </TouchableOpacity>
            </View>
            <View style={styles.radiusRow}>
              <Text style={styles.radiusLabel}>WITHIN</Text>
              {radiiKm.map((distance) => (
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityState={{ selected: radiusKm === distance }}
                  key={distance}
                  onPress={() => setRadiusKm(distance)}
                  style={[
                    styles.radiusChip,
                    radiusKm === distance && styles.radiusChipSelected,
                  ]}
                >
                  <Text
                    style={[
                      styles.radiusChipText,
                      radiusKm === distance && styles.radiusChipTextSelected,
                    ]}
                  >
                    {distance} km
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {loadingRestaurants ? (
              <View style={styles.loading}>
                <ActivityIndicator color={theme.accent} size="large" />
                <Text style={styles.mutedText}>Finding your next favorite...</Text>
              </View>
            ) : currentRestaurant && !finished ? (
              <>
                <Animated.View
                  {...panResponder.panHandlers}
                  style={[styles.restaurantCard, stylesForCard]}
                >
                  <View style={styles.cardArt}>
                    <Text style={styles.foodEmoji}>🍜</Text>
                    <View style={styles.distanceBadge}>
                      <Text style={styles.distanceText}>
                        {currentRestaurant.distanceKm.toFixed(1)} km away
                      </Text>
                    </View>
                    <Animated.Text
                      style={[styles.swipeStamp, styles.noStamp, stylesForCard.noStamp]}
                    >
                      PASS
                    </Animated.Text>
                    <Animated.Text
                      style={[styles.swipeStamp, styles.yesStamp, stylesForCard.yesStamp]}
                    >
                      YES!
                    </Animated.Text>
                  </View>
                  <View style={styles.cardInfo}>
                    <View style={styles.nameLine}>
                      <Text style={styles.restaurantName} numberOfLines={2}>
                        {currentRestaurant.name}
                      </Text>
                      {currentRestaurant.rating !== undefined && (
                        <Text style={styles.rating}>★ {currentRestaurant.rating.toFixed(1)}</Text>
                      )}
                    </View>
                    <Text style={styles.address} numberOfLines={2}>
                      {currentRestaurant.address}
                    </Text>
                    <View style={styles.detailsLine}>
                      <Text style={styles.meta}>
                        {currentRestaurant.priceLevel ? `${currentRestaurant.priceLevel}  ·  ` : ''}
                        {currentRestaurant.ratingCount
                          ? `${currentRestaurant.ratingCount} reviews`
                          : 'A local pick'}
                      </Text>
                      <TouchableOpacity
                        accessibilityRole="button"
                        onPress={() => void openDirections()}
                      >
                        <Text style={styles.directionsLink}>Directions ↗</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                </Animated.View>
                <View style={styles.voteButtons}>
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel="Vote yes for this restaurant"
                    disabled={loadingAction}
                    onPress={() => void vote('yes')}
                    style={[styles.voteButton, styles.yesButton]}
                  >
                    <Text style={styles.yesIcon}>♥</Text>
                    <Text style={styles.yesLabel}>Yes</Text>
                  </TouchableOpacity>
                  <Text style={styles.swipeHint}>SWIPE TO VOTE</Text>
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel="Pass on this restaurant"
                    disabled={loadingAction}
                    onPress={() => void vote('no')}
                    style={[styles.voteButton, styles.passButton]}
                  >
                    <Text style={styles.passIcon}>×</Text>
                    <Text style={styles.passLabel}>Pass</Text>
                  </TouchableOpacity>
                </View>
                {yesVotes !== null && (
                  <Text style={styles.voteCount}>
                    {yesVotes} of {memberCount} members voted yes
                  </Text>
                )}
              </>
            ) : (
              <View style={styles.emptyCard}>
                <Text style={styles.emptyEmoji}>🥂</Text>
                <Text style={styles.emptyTitle}>
                  {finished ? 'That’s the neighborhood!' : 'No places found yet'}
                </Text>
                <Text style={styles.bodyText}>
                  {finished
                    ? 'You’ve seen every restaurant in this search. Refresh to start again.'
                    : 'Try a larger distance or refresh to search again.'}
                </Text>
                <TouchableOpacity
                  accessibilityRole="button"
                  onPress={() => void refreshRestaurants()}
                  style={styles.primaryButton}
                >
                  <Text style={styles.primaryButtonText}>Find more restaurants</Text>
                </TouchableOpacity>
              </View>
            )}
            {!isSupabaseConfigured && (
              <Text style={styles.demoCaption}>
                Sample restaurants shown. Configure Supabase and the Google Places function to find real places.
              </Text>
            )}
          </View>
        )}

        {page === 'group' && (
          <View>
            <View style={styles.intro}>
              <Text style={styles.eyebrow}>GOOD FOOD IS BETTER TOGETHER</Text>
              <Text style={styles.title}>Your dinner{'\n'}crew.</Text>
              <Text style={styles.bodyText}>
                Invite up to 7 other people and vote on a place everyone loves.
              </Text>
            </View>
            {!session ? (
              <View style={styles.panel}>
                <Text style={styles.panelTitle}>Make it a group decision</Text>
                <Text style={styles.bodyText}>
                  Create an account or sign in to start a group and share votes.
                </Text>
                <TouchableOpacity
                  accessibilityRole="button"
                  onPress={() => setPage('settings')}
                  style={styles.primaryButton}
                >
                  <Text style={styles.primaryButtonText}>Set up your account</Text>
                </TouchableOpacity>
              </View>
            ) : group ? (
              <View style={styles.panel}>
                <Text style={styles.eyebrow}>YOUR GROUP</Text>
                <Text style={styles.groupTitle}>{group.name}</Text>
                <Text style={styles.bodyText}>
                  {memberCount} of 8 people · Share this code to invite your crew
                </Text>
                <View style={styles.inviteCode}>
                  <Text style={styles.inviteCodeLabel}>INVITE CODE</Text>
                  <Text style={styles.inviteCodeValue}>{group.invite_code}</Text>
                </View>
                <TouchableOpacity
                  accessibilityRole="button"
                  onPress={() => void shareInvite()}
                  style={styles.secondaryButton}
                >
                  <Text style={styles.secondaryButtonText}>Invite your friends</Text>
                </TouchableOpacity>
                <Text style={styles.smallNote}>
                  Friends can join with this code from their own Restaurant Matcher account.
                </Text>
              </View>
            ) : (
              <>
                <View style={styles.panel}>
                  <Text style={styles.panelTitle}>Start a dinner group</Text>
                  <Text style={styles.bodyText}>
                    You’ll get an invite code to share with up to 7 friends.
                  </Text>
                  <TextInput
                    accessibilityLabel="Dinner group name"
                    onChangeText={setGroupName}
                    placeholder="e.g. Friday Foodies"
                    placeholderTextColor={theme.muted}
                    style={styles.input}
                    value={groupName}
                  />
                  <TouchableOpacity
                    accessibilityRole="button"
                    disabled={loadingAction}
                    onPress={() => void createGroup()}
                    style={styles.primaryButton}
                  >
                    <Text style={styles.primaryButtonText}>Create my group</Text>
                  </TouchableOpacity>
                </View>
                <View style={styles.panel}>
                  <Text style={styles.panelTitle}>Joining a group?</Text>
                  <Text style={styles.bodyText}>Enter the invite code your friend shared.</Text>
                  <TextInput
                    accessibilityLabel="Group invite code"
                    autoCapitalize="characters"
                    onChangeText={setInviteCode}
                    placeholder="ENTER CODE"
                    placeholderTextColor={theme.muted}
                    style={styles.input}
                    value={inviteCode}
                  />
                  <TouchableOpacity
                    accessibilityRole="button"
                    disabled={loadingAction}
                    onPress={() => void joinGroup()}
                    style={styles.secondaryButton}
                  >
                    <Text style={styles.secondaryButtonText}>Join a group</Text>
                  </TouchableOpacity>
                </View>
              </>
            )}
          </View>
        )}

        {page === 'settings' && (
          <View>
            <View style={styles.intro}>
              <Text style={styles.eyebrow}>MAKE YOURSELF AT HOME</Text>
              <Text style={styles.title}>Your account.</Text>
              <Text style={styles.bodyText}>Manage your sign-in and app appearance.</Text>
            </View>
            <View style={styles.panel}>
              <View style={styles.settingRow}>
                <View style={styles.settingCopy}>
                  <Text style={styles.panelTitle}>Appearance</Text>
                  <Text style={styles.bodyText}>{darkMode ? 'Dark mode' : 'Light mode'}</Text>
                </View>
                <TouchableOpacity
                  accessibilityRole="switch"
                  accessibilityState={{ checked: darkMode }}
                  accessibilityLabel="Toggle dark mode"
                  onPress={() => void toggleTheme()}
                  style={[styles.themeSwitch, darkMode && styles.themeSwitchOn]}
                >
                  <View style={[styles.switchKnob, darkMode && styles.switchKnobOn]} />
                </TouchableOpacity>
              </View>
            </View>

            <View style={styles.panel}>
              <Text style={styles.panelTitle}>{session ? 'You’re signed in' : 'Your account'}</Text>
              {session ? (
                <>
                  <Text style={styles.bodyText}>{session.user.email}</Text>
                  <TouchableOpacity
                    accessibilityRole="button"
                    onPress={() => void signOut()}
                    style={styles.secondaryButton}
                  >
                    <Text style={styles.secondaryButtonText}>Sign out</Text>
                  </TouchableOpacity>
                </>
              ) : (
                <>
                  <Text style={styles.bodyText}>
                    Sign in to create or join a dinner group and sync votes.
                  </Text>
                  <TouchableOpacity
                    accessibilityRole="button"
                    disabled={loadingAction}
                    onPress={() => void signInWithGoogle()}
                    style={styles.googleButton}
                  >
                    <Text style={styles.googleButtonText}>G</Text>
                    <Text style={styles.googleButtonLabel}>Continue with Google</Text>
                  </TouchableOpacity>
                  <Text style={styles.orLabel}>OR USE EMAIL</Text>
                  <TextInput
                    accessibilityLabel="Email address"
                    autoCapitalize="none"
                    autoComplete="email"
                    keyboardType="email-address"
                    onChangeText={setEmail}
                    placeholder="Email address"
                    placeholderTextColor={theme.muted}
                    style={styles.input}
                    value={email}
                  />
                  <TextInput
                    accessibilityLabel="Password"
                    autoCapitalize="none"
                    onChangeText={setPassword}
                    placeholder="Password (6+ characters)"
                    placeholderTextColor={theme.muted}
                    secureTextEntry
                    style={styles.input}
                    value={password}
                  />
                  <TouchableOpacity
                    accessibilityRole="button"
                    disabled={loadingAction}
                    onPress={() => void authenticate()}
                    style={styles.primaryButton}
                  >
                    <Text style={styles.primaryButtonText}>
                      {signingUp ? 'Create account' : 'Sign in'}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    accessibilityRole="button"
                    onPress={() => setSigningUp((value) => !value)}
                    style={styles.textButton}
                  >
                    <Text style={styles.textButtonText}>
                      {signingUp ? 'Already have an account? Sign in' : 'New here? Create an account'}
                    </Text>
                  </TouchableOpacity>
                </>
              )}
            </View>
            {!isSupabaseConfigured && (
              <Text style={styles.demoCaption}>
                Supabase is not configured yet. Add the project URL and anon key to enable accounts.
              </Text>
            )}
          </View>
        )}
      </ScrollView>

      <View style={styles.bottomBar}>
        {([
          ['discover', '⌕', 'Discover'],
          ['group', '♧', 'My group'],
          ['settings', '⚙', 'Settings'],
        ] as const).map(([tab, icon, label]) => (
          <TouchableOpacity
            accessibilityRole="tab"
            accessibilityState={{ selected: page === tab }}
            key={tab}
            onPress={() => setPage(tab)}
            style={styles.tab}
          >
            <Text style={[styles.tabIcon, page === tab && styles.tabActive]}>{icon}</Text>
            <Text style={[styles.tabLabel, page === tab && styles.tabActive]}>{label}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );
}

function makeStyles(theme: (typeof colors)['light']) {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: theme.background },
    content: {
      paddingHorizontal: 22,
      paddingTop: Platform.OS === 'web' ? 24 : 56,
      paddingBottom: 30,
      maxWidth: 620,
      width: '100%',
      alignSelf: 'center',
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 22,
    },
    brand: { color: theme.text, fontSize: 12, fontWeight: '900', letterSpacing: 1.25 },
    subtitle: { color: theme.muted, fontSize: 12, marginTop: 4 },
    avatar: {
      width: 42,
      height: 42,
      borderRadius: 21,
      backgroundColor: theme.accentSoft,
      alignItems: 'center',
      justifyContent: 'center',
    },
    avatarText: { color: theme.accent, fontSize: 22, fontWeight: '700' },
    notice: {
      borderRadius: 12,
      paddingHorizontal: 14,
      paddingVertical: 11,
      marginBottom: 16,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    errorNotice: { backgroundColor: theme.accentSoft },
    successNotice: { backgroundColor: theme.greenSoft },
    errorText: { color: theme.accent, flex: 1, fontSize: 13 },
    successText: { color: theme.green, flex: 1, fontSize: 13 },
    dismiss: { color: theme.muted, fontSize: 22, paddingLeft: 12 },
    intro: { marginBottom: 24 },
    eyebrow: {
      color: theme.accent,
      fontSize: 10,
      fontWeight: '900',
      letterSpacing: 1.6,
      marginBottom: 9,
    },
    title: {
      color: theme.text,
      fontSize: 36,
      fontWeight: '900',
      letterSpacing: -1.3,
      lineHeight: 39,
    },
    bodyText: { color: theme.muted, fontSize: 14, lineHeight: 21, marginTop: 8 },
    distanceHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 12,
    },
    sectionTitle: { color: theme.text, fontSize: 17, fontWeight: '800' },
    refreshButton: { padding: 6 },
    refreshText: { color: theme.accent, fontSize: 13, fontWeight: '700' },
    radiusRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 17, gap: 7 },
    radiusLabel: {
      color: theme.muted,
      fontSize: 9,
      fontWeight: '800',
      letterSpacing: 1,
      marginRight: 2,
    },
    radiusChip: {
      backgroundColor: theme.surface,
      borderColor: theme.border,
      borderWidth: 1,
      borderRadius: 16,
      paddingHorizontal: 10,
      paddingVertical: 7,
    },
    radiusChipSelected: { backgroundColor: theme.text, borderColor: theme.text },
    radiusChipText: { color: theme.muted, fontSize: 11, fontWeight: '700' },
    radiusChipTextSelected: { color: theme.background },
    restaurantCard: {
      backgroundColor: theme.surface,
      borderRadius: 23,
      overflow: 'hidden',
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: 0.12,
      shadowRadius: 14,
      elevation: 4,
    },
    cardArt: {
      height: 210,
      backgroundColor: theme.accentSoft,
      alignItems: 'center',
      justifyContent: 'center',
      position: 'relative',
    },
    foodEmoji: { fontSize: 92 },
    distanceBadge: {
      position: 'absolute',
      left: 14,
      bottom: 13,
      backgroundColor: theme.surface,
      borderRadius: 20,
      paddingHorizontal: 11,
      paddingVertical: 7,
    },
    distanceText: { color: theme.text, fontSize: 11, fontWeight: '700' },
    swipeStamp: {
      position: 'absolute',
      top: 22,
      borderWidth: 3,
      borderRadius: 8,
      paddingHorizontal: 11,
      paddingVertical: 5,
      fontSize: 20,
      fontWeight: '900',
    },
    noStamp: { color: theme.accent, borderColor: theme.accent, right: 18, transform: [{ rotate: '10deg' }] },
    yesStamp: { color: theme.green, borderColor: theme.green, left: 18, transform: [{ rotate: '-10deg' }] },
    cardInfo: { paddingHorizontal: 18, paddingTop: 16, paddingBottom: 17 },
    nameLine: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
    restaurantName: { color: theme.text, fontSize: 20, fontWeight: '900', flex: 1, marginRight: 8 },
    rating: { color: theme.text, fontSize: 13, fontWeight: '800', marginTop: 3 },
    address: { color: theme.muted, fontSize: 12, lineHeight: 18, marginTop: 7 },
    detailsLine: {
      borderTopColor: theme.border,
      borderTopWidth: 1,
      marginTop: 12,
      paddingTop: 11,
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
    },
    meta: { color: theme.muted, fontSize: 11 },
    directionsLink: { color: theme.accent, fontSize: 12, fontWeight: '800' },
    voteButtons: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 16,
      marginTop: 18,
    },
    voteButton: {
      width: 63,
      height: 63,
      borderRadius: 32,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.surface,
      borderWidth: 1,
      borderColor: theme.border,
    },
    passButton: { borderColor: theme.accentSoft },
    yesButton: { borderColor: theme.greenSoft },
    passIcon: { color: theme.accent, fontSize: 30, lineHeight: 32 },
    yesIcon: { color: theme.green, fontSize: 21, lineHeight: 27 },
    passLabel: { color: theme.accent, fontSize: 10, fontWeight: '800' },
    yesLabel: { color: theme.green, fontSize: 10, fontWeight: '800' },
    swipeHint: { color: theme.muted, fontSize: 9, fontWeight: '800', letterSpacing: 1 },
    voteCount: { color: theme.green, fontSize: 12, fontWeight: '700', textAlign: 'center', marginTop: 10 },
    loading: { alignItems: 'center', justifyContent: 'center', minHeight: 330, gap: 12 },
    mutedText: { color: theme.muted, fontSize: 13 },
    emptyCard: {
      backgroundColor: theme.surface,
      borderRadius: 22,
      alignItems: 'center',
      paddingHorizontal: 25,
      paddingVertical: 35,
      marginTop: 10,
    },
    emptyEmoji: { fontSize: 42, marginBottom: 12 },
    emptyTitle: { color: theme.text, fontSize: 20, fontWeight: '900', textAlign: 'center' },
    primaryButton: {
      backgroundColor: theme.accent,
      borderRadius: 13,
      minHeight: 48,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 16,
      marginTop: 17,
    },
    primaryButtonText: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
    secondaryButton: {
      borderColor: theme.border,
      borderWidth: 1,
      borderRadius: 13,
      minHeight: 48,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 14,
    },
    secondaryButtonText: { color: theme.text, fontSize: 14, fontWeight: '800' },
    googleButton: {
      borderColor: theme.border,
      borderWidth: 1,
      borderRadius: 13,
      minHeight: 48,
      alignItems: 'center',
      justifyContent: 'center',
      flexDirection: 'row',
      marginTop: 16,
    },
    googleButtonText: { color: '#4285F4', fontSize: 18, fontWeight: '900', marginRight: 10 },
    googleButtonLabel: { color: theme.text, fontSize: 14, fontWeight: '800' },
    orLabel: {
      color: theme.muted,
      fontSize: 9,
      fontWeight: '800',
      letterSpacing: 1.2,
      textAlign: 'center',
      marginTop: 17,
    },
    demoCaption: {
      color: theme.muted,
      fontSize: 11,
      lineHeight: 17,
      marginTop: 14,
      textAlign: 'center',
    },
    panel: {
      backgroundColor: theme.surface,
      borderRadius: 19,
      borderWidth: 1,
      borderColor: theme.border,
      padding: 18,
      marginBottom: 15,
    },
    panelTitle: { color: theme.text, fontSize: 16, fontWeight: '800' },
    groupTitle: { color: theme.text, fontSize: 24, fontWeight: '900', marginTop: 3 },
    inviteCode: {
      backgroundColor: theme.input,
      borderRadius: 13,
      padding: 15,
      alignItems: 'center',
      marginTop: 18,
    },
    inviteCodeLabel: { color: theme.muted, fontSize: 9, fontWeight: '900', letterSpacing: 1.4 },
    inviteCodeValue: { color: theme.accent, fontSize: 27, fontWeight: '900', letterSpacing: 4, marginTop: 5 },
    smallNote: { color: theme.muted, fontSize: 11, lineHeight: 17, marginTop: 11 },
    input: {
      color: theme.text,
      backgroundColor: theme.input,
      borderRadius: 12,
      paddingHorizontal: 14,
      paddingVertical: 13,
      marginTop: 13,
      fontSize: 14,
    },
    settingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    settingCopy: { flex: 1 },
    themeSwitch: {
      width: 50,
      height: 29,
      borderRadius: 15,
      backgroundColor: theme.border,
      padding: 3,
      justifyContent: 'center',
    },
    themeSwitchOn: { backgroundColor: theme.accent },
    switchKnob: {
      width: 23,
      height: 23,
      borderRadius: 12,
      backgroundColor: '#FFFFFF',
      alignSelf: 'flex-start',
    },
    switchKnobOn: { alignSelf: 'flex-end' },
    textButton: { alignItems: 'center', paddingTop: 16 },
    textButtonText: { color: theme.accent, fontSize: 12, fontWeight: '700' },
    bottomBar: {
      flexDirection: 'row',
      borderTopColor: theme.border,
      borderTopWidth: 1,
      backgroundColor: theme.surface,
      paddingTop: 10,
      paddingBottom: Platform.OS === 'ios' ? 25 : 10,
      paddingHorizontal: 18,
    },
    tab: { flex: 1, alignItems: 'center', gap: 2 },
    tabIcon: { color: theme.muted, fontSize: 20, fontWeight: '700' },
    tabLabel: { color: theme.muted, fontSize: 10, fontWeight: '700' },
    tabActive: { color: theme.accent },
  });
}
