import React from 'react';
import NoIndex from '../../components/NoIndex';
import GithubAuthScreen from '../../components/screens/GithubAuthScreen';

export default function Layout(): React.ReactElement {
  return <><NoIndex /><GithubAuthScreen /></>;
}
